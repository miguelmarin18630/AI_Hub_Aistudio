#!/bin/bash
# AI Hub Web - Script de instalación para Ubuntu/Debian
# Uso: chmod +x install.sh && sudo ./install.sh

set -e

echo "=== AI Hub Web - Instalación ==="

# 1. Verificar Node.js
if ! command -v node &> /dev/null; then
    echo "Instalando Node.js 22..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
else
    NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
    if [ "$NODE_VERSION" -lt 22 ]; then
        echo "Se necesita Node.js 22+. Versión actual: $(node -v)"
        exit 1
    fi
fi
echo "Node.js: $(node -v)"

# 2. Verificar npm
if ! command -v npm &> /dev/null; then
    echo "npm no encontrado. Instalando..."
    sudo apt-get install -y npm
fi

# 3. Instalar dependencias
echo "Instalando dependencias..."
npm install

# 4. Compilar (si es necesario)
if [ ! -f "dist/index.html" ]; then
    echo "Compilando..."
    npm run build
fi

APP_USER="${SUDO_USER:-$USER}"
APP_DIR="$(pwd)"

# 5. Crear directorio de datos
sudo mkdir -p /var/lib/ai-hub
sudo chown "$APP_USER:$APP_USER" /var/lib/ai-hub

# 6. Crear servicio systemd
echo "Creando servicio systemd..."
sudo tee /etc/systemd/system/ai-hub-web.service > /dev/null <<EOF
[Unit]
Description=AI Hub Web
After=network.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=0.0.0.0
Environment=AIHUB_DATA_DIR=/var/lib/ai-hub
ExecStart=$(which node) server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

# 7. Habilitar y arrancar el servicio
sudo systemctl daemon-reload
sudo systemctl enable ai-hub-web
sudo systemctl start ai-hub-web

# 8. Configurar actualización automática desde GitHub (si es un repo Git)
if [ -d ".git" ] && [ -f "scripts/install-autoupdate.sh" ]; then
    echo "Configurando actualización automática desde GitHub..."
    sudo APP_DIR="$APP_DIR" APP_USER="$APP_USER" bash scripts/install-autoupdate.sh
fi

echo ""
echo "=== Instalación completada ==="
echo "La app está corriendo en http://localhost:3000"
echo "Para ver logs: sudo journalctl -u ai-hub-web -f"
echo "Para ver logs auto-update: sudo journalctl -u ai-hub-autoupdate -f"
echo "Para detener: sudo systemctl stop ai-hub-web"
echo "Para reiniciar: sudo systemctl restart ai-hub-web"
echo ""
echo "=== Siguiente paso: configurar el túnel de Cloudflare ==="
echo "1. Instala cloudflared: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
echo "2. Autentícate: cloudflared tunnel login"
echo "3. Crea un túnel: cloudflared tunnel create aistudio"
echo "4. Configura el DNS: cloudflared tunnel route dns aistudio aistudio.marinweb.org"
echo "5. Crea el config: ~/.cloudflared/config.yml"
echo "   tunnel: <TUNNEL_ID>"
echo "   credentials-file: ~/.cloudflared/<TUNNEL_ID>.json"
echo "   ingress:"
echo "     - hostname: aistudio.marinweb.org"
echo "       service: http://localhost:3000"
echo "     - service: http_status:404"
echo "6. Crea el servicio: sudo cloudflared service install"
echo "7. Arranca: sudo systemctl start cloudflared"