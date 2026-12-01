#!/usr/bin/env bash
# AI Hub Web - Instala la actualización automática desde GitHub (systemd timer por defecto, o cron).
# Uso:
#   sudo bash scripts/install-autoupdate.sh
#   sudo bash scripts/install-autoupdate.sh --interval 2min --branch main
#   sudo bash scripts/install-autoupdate.sh --cron
#   sudo bash scripts/install-autoupdate.sh --uninstall

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
BRANCH="${BRANCH:-main}"
SERVICE_NAME="${SERVICE_NAME:-ai-hub-web}"
INTERVAL="${INTERVAL:-2min}"
MODE="systemd"
ACTION="install"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --interval)
      INTERVAL="${2:?Falta valor para --interval}"
      shift 2
      ;;
    --branch)
      BRANCH="${2:?Falta valor para --branch}"
      shift 2
      ;;
    --service)
      SERVICE_NAME="${2:?Falta valor para --service}"
      shift 2
      ;;
    --cron)
      MODE="cron"
      shift
      ;;
    --uninstall)
      ACTION="uninstall"
      shift
      ;;
    *)
      echo "Opción no reconocida: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! "$BRANCH" =~ ^[a-zA-Z0-9._/-]{1,100}$ ]] || [[ "$BRANCH" == *".."* ]]; then
  echo "Nombre de rama no válido: $BRANCH" >&2
  exit 1
fi
if [[ ! "$SERVICE_NAME" =~ ^[a-zA-Z0-9._@-]{1,80}$ ]]; then
  echo "Nombre de servicio no válido: $SERVICE_NAME" >&2
  exit 1
fi
if [[ ! "$INTERVAL" =~ ^[0-9]+(s|sec|m|min|h|hr)$ ]]; then
  echo "Intervalo no válido (ej. 1min, 2min, 5min): $INTERVAL" >&2
  exit 1
fi

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Ejecuta este script con sudo: sudo bash scripts/install-autoupdate.sh" >&2
  exit 1
fi

if [[ "$ACTION" == "uninstall" ]]; then
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now ai-hub-autoupdate.timer 2>/dev/null || true
    systemctl stop ai-hub-autoupdate.service 2>/dev/null || true
    rm -f /etc/systemd/system/ai-hub-autoupdate.timer /etc/systemd/system/ai-hub-autoupdate.service
    systemctl daemon-reload
  fi
  rm -f /etc/cron.d/ai-hub-autoupdate
  echo "✓ Actualización automática desinstalada."
  exit 0
fi

if [[ ! -d "$APP_DIR/.git" ]]; then
  echo "Error: $APP_DIR no contiene un repositorio .git." >&2
  exit 1
fi

if [[ -z "${APP_USER:-}" ]]; then
  APP_USER="$(stat -c '%U' "$APP_DIR" 2>/dev/null || echo "${SUDO_USER:-ubuntu}")"
fi
if [[ ! "$APP_USER" =~ ^[a-zA-Z0-9._-]{1,64}$ ]]; then
  echo "Usuario no válido: $APP_USER" >&2
  exit 1
fi

chmod +x "$APP_DIR/scripts/auto-update.sh"

NODE_DIR=""
if command -v node >/dev/null 2>&1; then
  NODE_DIR="$(dirname "$(command -v node)")"
fi
UNIT_PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
if [[ -n "$NODE_DIR" && ":$UNIT_PATH:" != *":$NODE_DIR:"* ]]; then
  UNIT_PATH="$NODE_DIR:$UNIT_PATH"
fi

if [[ "$MODE" == "systemd" ]] && command -v systemctl >/dev/null 2>&1; then
  rm -f /etc/cron.d/ai-hub-autoupdate
  if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -q "aihub-autoupdate.sh"; then
    (crontab -l 2>/dev/null | grep -v "aihub-autoupdate.sh") | crontab - || true
  fi

  cat > /etc/systemd/system/ai-hub-autoupdate.service <<EOF
[Unit]
Description=AI Hub Web - Actualización automática desde GitHub
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
Environment=PATH=$UNIT_PATH
Environment=APP_DIR=$APP_DIR
Environment=APP_USER=$APP_USER
Environment=BRANCH=$BRANCH
Environment=SERVICE_NAME=$SERVICE_NAME
ExecStart=/bin/bash $APP_DIR/scripts/auto-update.sh
EOF

  cat > /etc/systemd/system/ai-hub-autoupdate.timer <<EOF
[Unit]
Description=Comprobar cambios en GitHub para AI Hub Web cada $INTERVAL

[Timer]
OnBootSec=1min
OnUnitActiveSec=$INTERVAL
AccuracySec=15s
Persistent=true

[Install]
WantedBy=timers.target
EOF

  systemctl daemon-reload
  systemctl enable --now ai-hub-autoupdate.timer
  echo "✓ Timer systemd instalado y activo (ai-hub-autoupdate.timer cada $INTERVAL)."
  echo "  - Estado: sudo systemctl status ai-hub-autoupdate.timer"
  echo "  - Logs:   sudo journalctl -u ai-hub-autoupdate -f"
  echo "  - Probar: sudo systemctl start ai-hub-autoupdate.service"
else
  # Cron tiene resolución de 1 minuto: se convierte el intervalo a una spec válida
  # (segundos -> minutos redondeando al alza; horas -> "0 */N ...").
  CRON_SPEC="*/2 * * * *"
  if [[ "$INTERVAL" =~ ^([0-9]+)(s|sec)$ ]]; then
    SECS=$((10#${BASH_REMATCH[1]}))
    MINS=$(( (SECS + 59) / 60 ))
    if [[ "$MINS" -lt 1 ]]; then MINS=1; fi
    if [[ "$MINS" -gt 59 ]]; then MINS=59; fi
    CRON_SPEC="*/$MINS * * * *"
  elif [[ "$INTERVAL" =~ ^([0-9]+)(m|min)$ ]]; then
    MINS=$((10#${BASH_REMATCH[1]}))
    if [[ "$MINS" -lt 1 ]]; then MINS=1; fi
    if [[ "$MINS" -gt 59 ]]; then MINS=59; fi
    CRON_SPEC="*/$MINS * * * *"
  elif [[ "$INTERVAL" =~ ^([0-9]+)(h|hr)$ ]]; then
    HOURS=$((10#${BASH_REMATCH[1]}))
    if [[ "$HOURS" -lt 1 ]]; then HOURS=1; fi
    if [[ "$HOURS" -gt 23 ]]; then HOURS=23; fi
    CRON_SPEC="0 */$HOURS * * *"
  fi
  cat > /etc/cron.d/ai-hub-autoupdate <<EOF
SHELL=/bin/bash
PATH=$UNIT_PATH
APP_DIR=$APP_DIR
APP_USER=$APP_USER
BRANCH=$BRANCH
SERVICE_NAME=$SERVICE_NAME
$CRON_SPEC root /bin/bash $APP_DIR/scripts/auto-update.sh >> /var/log/aihub-autoupdate.log 2>&1
EOF
  chmod 0644 /etc/cron.d/ai-hub-autoupdate
  echo "✓ Cron job instalado en /etc/cron.d/ai-hub-autoupdate ($CRON_SPEC)."
  echo "  - Logs: tail -f /var/log/aihub-autoupdate.log"
fi
