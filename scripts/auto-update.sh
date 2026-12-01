#!/usr/bin/env bash
# AI Hub Web - Comprueba cambios en GitHub y actualiza el servidor automáticamente.
# Diseñado para ejecutarse desde systemd (ai-hub-autoupdate.service) o cron.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
BRANCH="${BRANCH:-main}"
SERVICE_NAME="${SERVICE_NAME:-ai-hub-web}"
LOCK_FILE="${LOCK_FILE:-/tmp/ai-hub-autoupdate.lock}"

if [[ -z "${APP_USER:-}" ]]; then
  if command -v stat >/dev/null 2>&1; then
    APP_USER="$(stat -c '%U' "$APP_DIR" 2>/dev/null || id -un)"
  else
    APP_USER="$(id -un)"
  fi
fi

log() {
  printf '[ai-hub-autoupdate] %s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

# Evitar ejecuciones simultáneas
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    exit 0
  fi
fi

if [[ ! -d "$APP_DIR/.git" ]]; then
  log "Error: $APP_DIR no es un repositorio Git válido."
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  log "Error: git no está instalado."
  exit 1
fi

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

git_app() {
  run_as_app git -C "$APP_DIR" -c "safe.directory=$APP_DIR" "$@"
}

FETCH_ERR=""
if ! FETCH_ERR="$(git_app fetch --quiet origin "$BRANCH" 2>&1)"; then
  log "Error al consultar origin/$BRANCH: ${FETCH_ERR:-sin red o timeout}"
  exit 1
fi

LOCAL_SHA="$(git_app rev-parse HEAD)"
REMOTE_SHA="$(git_app rev-parse "origin/$BRANCH")"

if [[ "$LOCAL_SHA" == "$REMOTE_SHA" ]]; then
  exit 0
fi

log "Cambios detectados en $BRANCH: ${LOCAL_SHA:0:7} -> ${REMOTE_SHA:0:7}"

DEPS_CHANGED=0
if git_app diff --name-only "$LOCAL_SHA" "$REMOTE_SHA" | grep -qE '^(package\.json|package-lock\.json)$'; then
  DEPS_CHANGED=1
fi

if ! git_app pull --ff-only --quiet origin "$BRANCH"; then
  log "Aviso: fast-forward no disponible; sincronizando con reset --hard origin/$BRANCH"
  git_app reset --hard "origin/$BRANCH"
fi

if [[ "$DEPS_CHANGED" -eq 1 || ! -d "$APP_DIR/node_modules" ]]; then
  if command -v npm >/dev/null 2>&1; then
    log "Instalando dependencias de Node.js..."
    run_as_app npm --prefix "$APP_DIR" install --omit=dev --no-audit --no-fund
  fi
fi

# Comprobación rápida de sintaxis del frontend antes de reiniciar el servicio
if command -v node >/dev/null 2>&1; then
  for js_file in "$APP_DIR/public/app.js" "$APP_DIR/public/sw.js"; do
    if [[ -f "$js_file" ]] && ! node --check "$js_file"; then
      log "Error: fallo de sintaxis en $js_file. Se cancela el reinicio para mantener el servicio estable."
      exit 1
    fi
  done
fi

NEW_SHA="$(git_app rev-parse --short HEAD)"

if command -v systemctl >/dev/null 2>&1 && systemctl cat "$SERVICE_NAME" >/dev/null 2>&1; then
  log "Reiniciando servicio $SERVICE_NAME..."
  if [[ "$(id -u)" -eq 0 ]]; then
    systemctl restart "$SERVICE_NAME"
  else
    sudo systemctl restart "$SERVICE_NAME"
  fi
  log "Actualizado a $NEW_SHA y servicio '$SERVICE_NAME' reiniciado."
else
  log "Actualizado a $NEW_SHA (servicio '$SERVICE_NAME' no encontrado en systemd)."
fi
