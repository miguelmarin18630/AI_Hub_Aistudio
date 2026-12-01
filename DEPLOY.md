# AI Hub Web - Despliegue en servidor (acceso 24/7)

## Opción 1: Docker (recomendado)

### Requisitos
- Docker y Docker Compose instalados
- Servidor con al menos 2 GB de RAM

### Pasos
```bash
# 1. Clonar el repositorio
git clone https://github.com/miguelmarin18630/AI_Hub_Aistudio.git
cd AI_Hub_Aistudio

# 2. Construir y arrancar
docker compose up -d

# 3. Ver logs
docker compose logs -f

# 4. La app está en http://localhost:3000
```

### Configurar el túnel de Cloudflare
```bash
# 1. Instalar cloudflared
# Ubuntu/Debian:
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o cloudflared.deb
sudo dpkg -i cloudflared.deb

# 2. Autenticarse
cloudflared tunnel login

# 3. Crear túnel
cloudflared tunnel create aistudio

# 4. Configurar DNS
cloudflared tunnel route dns aistudio aistudio.marinweb.org

# 5. Crear config (~/.cloudflared/config.yml)
# tunnel: <TUNNEL_ID>
# credentials-file: ~/.cloudflared/<TUNNEL_ID>.json
# ingress:
#   - hostname: aistudio.marinweb.org
#     service: http://localhost:3000
#   - service: http_status:404

# 6. Instalar como servicio
sudo cloudflared service install
sudo systemctl start cloudflared
sudo systemctl enable cloudflared
```

### Actualizar la app
```bash
cd AI_Hub_Aistudio
git pull
docker compose build
docker compose up -d
```

---

## Opción 2: Instalación directa (sin Docker)

### Requisitos
- Ubuntu 22.04+ o Debian 12+
- Node.js 22+
- 2 GB de RAM mínimo

### Pasos
```bash
# 1. Clonar
git clone https://github.com/miguelmarin18630/AI_Hub_Aistudio.git
cd AI_Hub_Aistudio

# 2. Ejecutar script de instalación
chmod +x install.sh
sudo ./install.sh

# 3. Configurar el túnel (ver arriba)
```

### Actualización automática desde GitHub (`systemd` o `cron`)
`install.sh` configura automáticamente un timer de `systemd` (`ai-hub-autoupdate.timer`) que revisa GitHub cada 2 minutos y ejecuta `git pull` + reinicio solo cuando hay commits nuevos.

Si ya tenías el servidor instalado y quieres activarlo:
```bash
cd AI_Hub_Aistudio
git pull
sudo bash scripts/install-autoupdate.sh          # Timer systemd cada 2 min (recomendado)
# o si prefieres cron:
sudo bash scripts/install-autoupdate.sh --cron
```

Comprobar estado y logs:
```bash
sudo systemctl status ai-hub-autoupdate.timer
sudo journalctl -u ai-hub-autoupdate -f
```

### Limpieza de disco en el servidor
Para liberar espacio ocupado por temporales antiguos, logs grandes, cachés/paquetes no utilizados de `npm`/`apt` y descargas parciales de Ollama (sin tocar tus datos ni modelos completados):
```bash
sudo bash scripts/clean-disk.sh --dry-run   # Simular antes de borrar
sudo bash scripts/clean-disk.sh             # Ejecutar limpieza
```

---

## Opción 3: Oracle Cloud (gratis perpetuo)

Oracle Cloud ofrece una VM gratuita (Always Free) con:
- 1 OCPU, 1 GB RAM (ARM) o 1/8 OCPU, 1 GB RAM (AMD)
- 200 GB de almacenamiento
- Ancho de banda de 10 TB/mes

### Pasos
1. Crear cuenta en [cloud.oracle.com](https://cloud.oracle.com)
2. Crear una VM "Always Free" (Ubuntu 22.04, ARM o AMD)
3. Conectar por SSH
4. Ejecutar el script `install.sh`
5. Configurar el túnel de Cloudflare

**Nota**: Con 1 GB de RAM, la app funcionará pero será lenta con muchos usuarios. Para uso personal, es suficiente.

---

## Opción 4: Raspberry Pi

### Requisitos
- Raspberry Pi 4 o 5 (4 GB RAM recomendado)
- Tarjeta microSD (32 GB+)
- Raspberry Pi OS (64-bit)

### Pasos
1. Instalar Raspberry Pi OS
2. Conectar por SSH
3. Ejecutar el script `install.sh`
4. Configurar el túnel de Cloudflare

**Nota**: La Raspberry Pi es ideal para tener la app siempre encendida en casa con bajo consumo (~5W).

---

## Ollama en el servidor

Si quieres modelos locales en el servidor:
- **Con GPU NVIDIA**: Usa la imagen `ollama/ollama` con soporte GPU en Docker.
- **Sin GPU**: Ollama funcionará en CPU (lento). Mejor usar solo proveedores remotos (OpenRouter, Groq, etc.).

Para usar Ollama en el servidor, descomenta la sección `ollama` en `docker-compose.yml`.

## Variables de entorno

| Variable | Descripción | Default |
|---|---|---|
| `PORT` | Puerto del servidor | 3000 |
| `HOST` | Host del servidor | 0.0.0.0 |
| `AIHUB_DATA_DIR` | Directorio de datos | /data (Docker) o ~/.config/aihub |
| `OLLAMA_URL` | URL de Ollama | http://127.0.0.1:11434 |
| `OLLAMA_VULKAN` | Desactivar Vulkan | 0 (recomendado en servidores sin GPU) |
| `OLLAMA_KEEP_ALIVE` | Tiempo que el modelo se mantiene cargado | 30m |

## Backup de datos

Los datos del usuario se guardan en el volumen Docker `ai-hub-data`. Para hacer backup:
```bash
docker run --rm -v ai-hub-data:/data -v $(pwd):/backup alpine tar czf /backup/ai-hub-backup.tar.gz -C /data .
```

Para restaurar:
```bash
docker run --rm -v ai-hub-data:/data -v $(pwd):/backup alpine tar xzf /backup/ai-hub-backup.tar.gz -C /data
```