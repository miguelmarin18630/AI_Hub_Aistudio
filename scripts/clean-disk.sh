#!/usr/bin/env bash
# AI Hub Web - Script de limpieza de disco para servidores Linux (Ubuntu/Debian).
# Identifica y limpia temporales antiguos, logs excesivos, paquetes/cachés de npm/apt
# no utilizados y descargas parciales huérfanas de Ollama sin tocar datos de usuario.
#
# Uso:
#   sudo bash scripts/clean-disk.sh --dry-run
#   sudo bash scripts/clean-disk.sh
#   sudo bash scripts/clean-disk.sh --days 7 --journal-size 100M --aggressive

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
DAYS=7
JOURNAL_SIZE="100M"
LOG_MAX_MB=20
DRY_RUN=0
AGGRESSIVE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run|-n)
      DRY_RUN=1
      shift
      ;;
    --days)
      DAYS="${2:?Falta valor numérico para --days}"
      shift 2
      ;;
    --journal-size)
      JOURNAL_SIZE="${2:?Falta tamaño para --journal-size (ej. 100M)}"
      shift 2
      ;;
    --aggressive)
      AGGRESSIVE=1
      shift
      ;;
    --help|-h)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      echo "Opción no reconocida: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! "$DAYS" =~ ^[0-9]+$ ]] || [[ "$DAYS" -lt 1 ]]; then
  echo "Valor inválido para --days (usa un entero >= 1): $DAYS" >&2
  exit 1
fi
if [[ ! "$JOURNAL_SIZE" =~ ^[0-9]+[KMG]$ ]]; then
  echo "Valor inválido para --journal-size (ej. 100M, 500M, 1G): $JOURNAL_SIZE" >&2
  exit 1
fi

if [[ -z "${APP_USER:-}" ]]; then
  if command -v stat >/dev/null 2>&1; then
    APP_USER="$(stat -c '%U' "$APP_DIR" 2>/dev/null || echo "${SUDO_USER:-$(id -un)}")"
  else
    APP_USER="${SUDO_USER:-$(id -un)}"
  fi
fi

log() {
  printf '[clean-disk] %s\n' "$*"
}

human_kb() {
  local kb="${1:-0}"
  if [[ "$kb" -ge 1048576 ]]; then
    awk -v k="$kb" 'BEGIN { printf "%.2f GB", k/1048576 }'
  elif [[ "$kb" -ge 1024 ]]; then
    awk -v k="$kb" 'BEGIN { printf "%.1f MB", k/1024 }'
  else
    printf '%s KB' "$kb"
  fi
}

free_kb_on() {
  df -Pk "$1" 2>/dev/null | awk 'NR==2 { print $4 + 0 }'
}

run_as_app() {
  if [[ "$(id -u)" -eq 0 && "$APP_USER" != "root" ]] && id "$APP_USER" >/dev/null 2>&1; then
    if command -v runuser >/dev/null 2>&1; then
      runuser -u "$APP_USER" -- "$@"
      return $?
    elif command -v su >/dev/null 2>&1; then
      su -s /bin/bash "$APP_USER" -c "$(printf '%q ' "$@")"
      return $?
    fi
  fi
  "$@"
}

TARGET_FS="$APP_DIR"
[[ -d "$TARGET_FS" ]] || TARGET_FS="/"

BEFORE_KB="$(free_kb_on "$TARGET_FS")"
log "Espacio libre inicial en $TARGET_FS: $(human_kb "$BEFORE_KB")"
if [[ "$DRY_RUN" -eq 1 ]]; then
  log "Modo simulación (--dry-run): no se eliminará ningún archivo."
fi
if [[ "$(id -u)" -ne 0 ]]; then
  log "Aviso: ejecutándose sin root; algunas rutas del sistema (/var/log, apt, journald) pueden omitirse."
fi

# 1. Archivos temporales antiguos (/tmp, /var/tmp y residuos en APP_DIR)
log "--- 1. Analizando archivos temporales antiguos (> ${DAYS} días) ---"
for tmp_root in /tmp /var/tmp; do
  [[ -d "$tmp_root" ]] || continue
  count=$(find "$tmp_root" -xdev -mindepth 1 -type f -mtime +"$DAYS" \
    ! -name 'ai-hub-autoupdate.lock' \
    ! -path '*/systemd-private-*' \
    ! -path '*/.X11-unix/*' \
    ! -path '*/tmux-*' 2>/dev/null | wc -l | tr -d ' ')
  kb=$(find "$tmp_root" -xdev -mindepth 1 -type f -mtime +"$DAYS" \
    ! -name 'ai-hub-autoupdate.lock' \
    ! -path '*/systemd-private-*' \
    ! -path '*/.X11-unix/*' \
    ! -path '*/tmux-*' -printf '%k\n' 2>/dev/null | awk '{s+=$1} END {print s+0}')
  log "$tmp_root: $count archivos antiguos ($(human_kb "$kb"))"
  if [[ "$DRY_RUN" -eq 0 && "$count" -gt 0 ]]; then
    find "$tmp_root" -xdev -mindepth 1 -type f -mtime +"$DAYS" \
      ! -name 'ai-hub-autoupdate.lock' \
      ! -path '*/systemd-private-*' \
      ! -path '*/.X11-unix/*' \
      ! -path '*/tmux-*' -delete 2>/dev/null || true
    find "$tmp_root" -xdev -mindepth 1 -type d -empty -mtime +"$DAYS" \
      ! -path '*/systemd-private-*' \
      ! -path '*/.X11-unix*' -delete 2>/dev/null || true
  fi
done

if [[ -d "$APP_DIR" ]]; then
  app_tmp_count=$(find "$APP_DIR" -maxdepth 3 -type f -name '*.tmp' -mtime +1 ! -path '*/.git/*' 2>/dev/null | wc -l | tr -d ' ')
  if [[ "$app_tmp_count" -gt 0 ]]; then
    log "$APP_DIR: $app_tmp_count archivos .tmp antiguos"
    if [[ "$DRY_RUN" -eq 0 ]]; then
      find "$APP_DIR" -maxdepth 3 -type f -name '*.tmp' -mtime +1 ! -path '*/.git/*' -delete 2>/dev/null || true
    fi
  fi
fi

# 2. Registros de logs excesivos (systemd journal, logs rotados y logs grandes)
log "--- 2. Analizando registros de logs excesivos ---"
if command -v journalctl >/dev/null 2>&1; then
  journal_usage="$(journalctl --disk-usage 2>/dev/null || true)"
  [[ -n "$journal_usage" ]] && log "systemd journal: $journal_usage"
  if [[ "$DRY_RUN" -eq 0 && "$(id -u)" -eq 0 ]]; then
    journalctl --vacuum-size="$JOURNAL_SIZE" >/dev/null 2>&1 || true
    log "systemd journal recortado a <= $JOURNAL_SIZE"
  fi
fi

if [[ -d /var/log ]]; then
  rot_count=$(find /var/log -type f \( -name '*.gz' -o -name '*.old' -o -regex '.*\.[0-9]+$' \) -mtime +"$DAYS" 2>/dev/null | wc -l | tr -d ' ')
  rot_kb=$(find /var/log -type f \( -name '*.gz' -o -name '*.old' -o -regex '.*\.[0-9]+$' \) -mtime +"$DAYS" -printf '%k\n' 2>/dev/null | awk '{s+=$1} END {print s+0}')
  log "/var/log rotados (> ${DAYS}d): $rot_count archivos ($(human_kb "$rot_kb"))"
  if [[ "$DRY_RUN" -eq 0 && "$(id -u)" -eq 0 && "$rot_count" -gt 0 ]]; then
    find /var/log -type f \( -name '*.gz' -o -name '*.old' -o -regex '.*\.[0-9]+$' \) -mtime +"$DAYS" -delete 2>/dev/null || true
  fi

  # Recortar logs grandes (> LOG_MAX_MB) conservando las últimas 500 líneas
  while IFS= read -r -d '' big_log; do
    size_kb=$(du -k "$big_log" 2>/dev/null | awk '{print $1+0}')
    log "Log grande detectado: $big_log ($(human_kb "$size_kb"))"
    if [[ "$DRY_RUN" -eq 0 && "$(id -u)" -eq 0 ]]; then
      tmp_tail="$(mktemp)"
      tail -n 500 "$big_log" > "$tmp_tail" 2>/dev/null || true
      cat "$tmp_tail" > "$big_log" 2>/dev/null || true
      rm -f "$tmp_tail"
      log "  -> Recortado a las últimas 500 líneas"
    fi
  done < <(find /var/log -type f -name '*.log' -size "+${LOG_MAX_MB}M" -print0 2>/dev/null)
fi

# 3. Paquetes y cachés de npm / apt no utilizados
log "--- 3. Analizando paquetes de npm y cachés del sistema ---"
if command -v npm >/dev/null 2>&1; then
  app_home="$(getent passwd "$APP_USER" 2>/dev/null | cut -d: -f6 || echo "$HOME")"
  for npm_dir in "$app_home/.npm" "/root/.npm"; do
    [[ -d "$npm_dir" ]] || continue
    npm_kb=$(du -sk "$npm_dir" 2>/dev/null | awk '{print $1+0}')
    log "Caché npm en $npm_dir: $(human_kb "$npm_kb")"
    if [[ "$DRY_RUN" -eq 0 ]]; then
      if [[ "$npm_dir" == "/root/.npm" && "$(id -u)" -eq 0 ]]; then
        npm cache clean --force >/dev/null 2>&1 || true
      elif [[ "$npm_dir" == "$app_home/.npm" ]]; then
        run_as_app npm cache clean --force >/dev/null 2>&1 || true
      fi
      if [[ -d "$npm_dir/_npx" ]]; then
        find "$npm_dir/_npx" -mindepth 1 -maxdepth 1 -mtime +"$DAYS" -exec rm -rf {} + 2>/dev/null || true
      fi
    fi
  done

  if [[ -f "$APP_DIR/package.json" && -d "$APP_DIR/node_modules" ]]; then
    if [[ "$DRY_RUN" -eq 1 ]]; then
      extra_pkgs="$(run_as_app npm --prefix "$APP_DIR" ls --depth=0 2>&1 | grep -c 'extraneous' || true)"
      log "Paquetes npm sobrantes (extraneous) en $APP_DIR/node_modules: $extra_pkgs"
    else
      log "Eliminando paquetes npm sobrantes en $APP_DIR (npm prune)..."
      run_as_app npm --prefix "$APP_DIR" prune --no-audit --no-fund >/dev/null 2>&1 || true
    fi
  fi
fi

if command -v apt-get >/dev/null 2>&1 && [[ "$(id -u)" -eq 0 ]]; then
  apt_kb=$(du -sk /var/cache/apt/archives 2>/dev/null | awk '{print $1+0}')
  log "Caché de paquetes apt: $(human_kb "$apt_kb")"
  if [[ "$DRY_RUN" -eq 0 ]]; then
    DEBIAN_FRONTEND=noninteractive apt-get autoremove -y -qq >/dev/null 2>&1 || true
    apt-get clean >/dev/null 2>&1 || true
  fi
fi

# 4. Descargas parciales antiguas de Ollama (no toca modelos completados)
log "--- 4. Comprobando descargas parciales de Ollama ---"
ollama_min_age=60
[[ "$AGGRESSIVE" -eq 1 ]] && ollama_min_age=10
for blobs_dir in "${OLLAMA_MODELS:-}/blobs" "/usr/share/ollama/.ollama/models/blobs" "$HOME/.ollama/models/blobs"; do
  [[ -d "$blobs_dir" ]] || continue
  part_count=$(find "$blobs_dir" -maxdepth 1 -type f -name '*-partial*' -mmin +"$ollama_min_age" 2>/dev/null | wc -l | tr -d ' ')
  part_kb=$(find "$blobs_dir" -maxdepth 1 -type f -name '*-partial*' -mmin +"$ollama_min_age" -printf '%k\n' 2>/dev/null | awk '{s+=$1} END {print s+0}')
  if [[ "$part_count" -gt 0 ]]; then
    log "Blobs parciales huérfanos en $blobs_dir: $part_count archivos ($(human_kb "$part_kb"))"
    if [[ "$DRY_RUN" -eq 0 && ( "$(id -u)" -eq 0 || -w "$blobs_dir" ) ]]; then
      find "$blobs_dir" -maxdepth 1 -type f -name '*-partial*' -mmin +"$ollama_min_age" -delete 2>/dev/null || true
    fi
  else
    models_kb=$(du -sk "$(dirname "$blobs_dir")" 2>/dev/null | awk '{print $1+0}')
    log "Ollama en $(dirname "$blobs_dir"): sin descargas parciales (modelos totales: $(human_kb "$models_kb"))"
  fi
done

AFTER_KB="$(free_kb_on "$TARGET_FS")"
RECOVERED_KB=$(( AFTER_KB - BEFORE_KB ))
if [[ "$RECOVERED_KB" -lt 0 ]]; then
  RECOVERED_KB=0
fi

log "=== Resumen ==="
log "Espacio libre actual en $TARGET_FS: $(human_kb "$AFTER_KB")"
if [[ "$DRY_RUN" -eq 0 ]]; then
  log "Espacio recuperado: $(human_kb "$RECOVERED_KB")"
fi
