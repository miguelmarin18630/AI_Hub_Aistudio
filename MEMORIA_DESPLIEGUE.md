# AI Hub — Memoria de despliegue y manual de funcionamiento

> Última actualización: 04/12/2026 · versión de la app **1.14.20** · commit **pendiente**

---

## 1. Resumen

La app **AI Hub** (chat con modelos de IA) ya no depende del PC. Corre en una máquina
virtual **gratuita y siempre encendida** de Oracle Cloud, y se publica en internet a través
de un túnel de Cloudflare:

```
Móvil / PC  ──HTTPS──▶  Cloudflare (aistudio.marinweb.org)
                              │  túnel saliente (QUIC)
                              ▼
                    Servidor Oracle (Ubuntu 22.04 ARM)
                       ├─ ai-hub-web  (Node, :3000)
                       ├─ cloudflared (túnel)
                       └─ ollama      (127.0.0.1:11434, opcional)
```

- **URL:** https://aistudio.marinweb.org/
- **No hay puertos abiertos a internet.** El túnel es *saliente*: el servidor conecta con
  Cloudflare y Cloudflare le manda el tráfico. Ollama escucha solo en `127.0.0.1`.
- **El PC ya no hace falta** para que la web funcione: ni servidor Node, ni túnel, ni Ollama.

---

## 2. Datos del servidor

| Dato | Valor |
|---|---|
| Proveedor | Oracle Cloud Always Free |
| Región | `me-jeddah-1` |
| Forma | `VM.Standard.A1.Flex` · 4 OCPU · 24 GB RAM (ARM aarch64) |
| Sistema | Ubuntu 22.04.5 LTS (kernel 6.8) |
| IP pública reservada | `130.110.100.145` |
| Usuario SSH | `ubuntu` |
| Clave SSH (PC) | `C:\Proyectos\ssh-key-2026-11-29.key` |
| Node / npm | v22.23.5 / 10.9.9 |
| Código | `/home/ubuntu/AI_Hub_Aistudio` |
| Datos de la app | `/var/lib/ai-hub/web` (`AIHUB_DATA_DIR=/var/lib/ai-hub`) |
| Disco | 45 GB (≈ 36 GB libres antes de los modelos) |

### Conectarse

```powershell
ssh -i "C:\Proyectos\ssh-key-2026-11-29.key" ubuntu@130.110.100.145
```

> **La ventana SSH se puede cerrar sin problema.** Los tres servicios corren bajo `systemd`
> y siguen funcionando aunque cierres la sesión, apagues el PC o se caiga la conexión.

---

## 3. Servicios (systemd)

| Servicio | Qué hace | Arranque automático |
|---|---|---|
| `ai-hub-web` | App Node en el puerto 3000 | `enabled` ✅ |
| `cloudflared` | Túnel a Cloudflare | `enabled` ✅ |
| `ollama` | Modelos locales en `127.0.0.1:11434` | `enabled` ✅ |

### `ai-hub-web` (`/etc/systemd/system/ai-hub-web.service`)

```ini
[Unit]
Description=AI Hub Web
After=network.target
[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/AI_Hub_Aistudio
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=0.0.0.0
Environment=AIHUB_DATA_DIR=/var/lib/ai-hub
ExecStart=/usr/bin/node server.ts
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
```

> Corre como `ubuntu` (no root) y se reinicia solo si falla.

### `cloudflared` (`/etc/cloudflared/config.yml`)

```yaml
tunnel: e6f61b7a-2a3a-47ce-b8e8-8bca5fdb50f4
credentials-file: /home/ubuntu/.cloudflared/e6f61b7a-2a3a-47ce-b8e8-8bca5fdb50f4.json
ingress:
  - hostname: aistudio.marinweb.org
    service: http://localhost:3000
  - service: http_status:404
```

- Túnel: **`aistudio`** · ID `e6f61b7a-2a3a-47ce-b8e8-8bca5fdb50f4`
- DNS: `aistudio.marinweb.org` → CNAME a `<túnel>.cfargotunnel.com` (nube naranja / proxied)

### `ollama`

- Escucha **solo** en `127.0.0.1:11434` → no accesible desde fuera.
- Los modelos se guardan en `/usr/share/ollama/.ollama/models`.

---

## 4. Historial de lo que se hizo

### 4.1 Código de la app (local)

- **Detección de hardware** (`src/hardware.ts`): RAM total/libre, GPU (nvidia-smi / WMI) y
  VRAM, con caché de 5 minutos.
- **Aviso de "cabe / no cabe"** en la lista de modelos:
  `✓ Cabe`, `⚠ Justo`, `✕ No cabe`, `☁ Nube`, `⏳ Límite`.
  Fórmula: `necesita = tamaño × 1,12 + 0,6 GB` frente a `capacidad = RAM total − reservado`
  (reservado = 20 % de la RAM, entre 2 y 6 GB).
- Los modelos que **no caben** se marcan en rojo y **no se autoseleccionan**.
- Los modelos con **límite de free-tier** se marcan aparte y se saltan en el auto-cambio.
- Endpoints nuevos: `/api/hardware`, `/api/ollama/status`, `/api/ollama/start`,
  `/api/ollama/delete`; contexto real por modelo vía `/api/show`.
- Botón de borrar modelo, filtro "Solo los que caben", rediseño del botón copiar.
- Arreglo del `JSON` mal formado en el cuerpo de las peticiones.
- **Límite por tokens/minuto (TPM)**: el contexto se recorta también contra el TPM
  del proveedor (Groq/Cerebras/SambaNova en su tier gratuito), no solo contra la
  ventana del modelo. Si aun así el proveedor responde `413`, se reintenta con el
  hilo recortado y se avisa en el chat. Cada proveedor admite un campo opcional
  «TPM» (Ajustes → Proveedores) para planes de pago.
- **Etiqueta «Gratis»**: los modelos de imagen/vídeo ya no se marcan como gratuitos
  por llevar `flash` en el nombre ni por el tier gratuito de texto; solo si su ID
  lo declara (`…-free`) o si el usuario marca «Todos los modelos son gratuitos».
- **Motor por proveedor**: cada proveedor puede configurar un «motor» (`chat`, `files`,
  `agent`, `multimodal`) que determina el comportamiento del chat:
  - `chat` (por defecto): envía historial con recorte TPM.
  - `files`: chat + acceso a herramientas del proyecto.
  - `agent`: agente completo (shell, archivos, git) mediante OpenCode.
  - `multimodal`: chat con imágenes y vídeo.
- **Llamada directa (`client_direct`)**: checkbox por proveedor. Cuando está activado
  y el proveedor es Ollama con base `localhost:11434`, el navegador se conecta directo
  al motor Ollama en la PC, saltándose el servidor AI Hub, el recorte TPM y el
  historial triminado. El modelo responde usando la GPU/CPU de la máquina local.

### 4.2 Servidor Oracle

1. Instancia `VM.Standard.A1.Flex` creada (1 OCPU / 6 GB) y luego ampliada a
   **4 OCPU / 24 GB** (parando la instancia, Edit → Shape → Start).
2. Ubuntu actualizado, Node.js 22 instalado, repo clonado, `npm install` + build.
3. Servicio `ai-hub-web` creado y habilitado; responde en `localhost:3000`.
4. `cloudflared` instalado en `/usr/local/bin`, `tunnel login`, servicio creado y habilitado.
5. DNS reapuntado al túnel nuevo (ver incidencia 5.1).
6. `ollama` instalado y habilitado, escuchando solo en localhost.
7. Servicio cambiado de `User=root` a `User=ubuntu` + `chown` del repo y de los datos
   (arregla el `EACCES` de `npm install`).

### 4.3 PC local

- Servicio `Cloudflared` de Windows **detenido y deshabilitado**.
- Eliminados `Iniciar_Todo.bat` / `.vbs`; nuevo `iniciar.cmd` (web + túnel en pestañas).
- `Iniciar_Ollama.bat` con `OLLAMA_VULKAN=0` (la GPU AMD R5 M330 provoca cuelgues con Vulkan),
  `OLLAMA_KEEP_ALIVE=30m`, `OLLAMA_HOST=127.0.0.1:11434`.
- Tareas programadas **`AI Hub Web`** (python antiguo) y **`Cloudflare Tunnel AI Hub`**
  (túnel viejo) → **deshabilitadas** para que no compitan con el servidor.

---

## 5. Incidencias resueltas

### 5.1 Error 1033 de Cloudflare

**Síntoma:** la web devuelve `Error 1033 · Cloudflare Tunnel error`.
**Causa:** el DNS de `aistudio.marinweb.org` seguía apuntando al túnel viejo del PC
(`a03b430f-…`), que ya no existía.
**Solución:**

```bash
cloudflared tunnel route dns --overwrite-dns e6f61b7a-2a3a-47ce-b8e8-8bca5fdb50f4 aistudio.marinweb.org
```

Tarda **4–5 minutos** en propagar en el edge de Cloudflare. Si vuelve a pasar:

```bash
cloudflared tunnel list          # el túnel debe tener conexiones
sudo systemctl status cloudflared
```

### 5.2 Pantalla negra

**Síntoma:** la página carga pero se queda en negro (sin login).
**Causa:** el servidor servía un `public/app.js` antiguo con un `await` fuera de una función
`async` (`SyntaxError: await is only valid in async functions`), que rompía todo el JS.
El arreglo existía en local pero **no se había subido a GitHub**.
**Solución:** commit `3cee2d1` + `git pull` en el servidor + reinicio. Para comprobar:

```bash
node --check public/app.js     # debe salir sin errores
```

### 5.3 `npm install` con `EACCES`

**Causa:** `node_modules` se instaló como `root` y el servicio también corría como `root`.
**Solución:** `sudo chown -R ubuntu:ubuntu ~/AI_Hub_Aistudio /var/lib/ai-hub` y
`User=ubuntu` en el unit. Ya se puede hacer `npm install` sin `sudo`.

---

## 6. Funcionamiento diario

### Abrir la app

- Desde cualquier sitio: **https://aistudio.marinweb.org/**
- Primer acceso: se crea el **código maestro de administrador** (mín. 6 caracteres).
- Desde 🔑 **Accesos** se generan códigos de invitación para otras personas.

### Proveedores configurados en el servidor

Las claves se copiaron desde el PC (`%APPDATA%\AIHub\config.json`) al fichero del servidor
`/var/lib/ai-hub/web/users/miguel/config.json` y se verificaron contra la API real:

| Proveedor | Prueba `/models` | Modelos |
|---|---|---|
| OpenAI | ✅ 200 | 103 |
| Google Gemini | ✅ 200 | 65 |
| Groq | ✅ 200 | 11 |
| DeepSeek | ✅ 200 | 2 |
| OpenRouter | ✅ 200 | catálogo completo |
| Ollama (Local) | ✅ 200 | 6 instalados |

> Copias de seguridad del fichero antes de cada cambio: `config.json.bak` y `config.json.bak2`.

### ¿Hay que arrancar algo en el PC?

**No.** Ni servidor, ni túnel, ni Ollama. Todo vive en Oracle y arranca solo al reiniciar
la máquina (`enabled`).

### Actualizar la app (flujo Git)

En el PC:

```powershell
cd C:\Proyectos\AI_Hub_Aistudio
# opción A: doble clic en Subir_A_GitHub.bat
# opción B:
git add -A; git commit -m "cambios"; git push origin main
```

En el servidor (manual):

```bash
cd ~/AI_Hub_Aistudio
git pull
npm install
sudo systemctl restart ai-hub-web
```

En el servidor (automático, `ai-hub-autoupdate.timer` cada 2 min):

```bash
cd ~/AI_Hub_Aistudio
sudo bash scripts/install-autoupdate.sh   # instala/reaplica el timer
# Ver estado y logs:
sudo systemctl status ai-hub-autoupdate.timer
sudo systemctl list-timers ai-hub-autoupdate.timer
sudo journalctl -u ai-hub-autoupdate -f
```

Cada ejecución de `scripts/auto-update.sh` hace: `git fetch` → si hay cambios,
`git pull --ff-only` (o `reset --hard origin/main` si no hay fast-forward) →
`npm install` **solo si cambian `package.json`/`package-lock.json`** → comprueba
`node --check` de `public/app.js` y `public/sw.js` (**si falla, no reinicia**) →
`systemctl restart ai-hub-web`. Usa `flock` para no solaparse y ejecuta git/npm
como `ubuntu`. Instalar el timer elimina cualquier resto de cron antiguo
(`/etc/cron.d/ai-hub-autoupdate` o una línea en el crontab de root).

Para traer cambios del servidor al PC: `Actualizar_Desde_GitHub.bat`.

### Comandos útiles (servidor)

```bash
# Estado
sudo systemctl status ai-hub-web cloudflared ollama
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000

# Logs en vivo
sudo journalctl -u ai-hub-web -f
sudo journalctl -u cloudflared -f
sudo journalctl -u ollama -f

# Reiniciar
sudo systemctl restart ai-hub-web
sudo systemctl restart cloudflared

# Tras reiniciar la VM, comprobar que todo volvió
systemctl is-active ai-hub-web cloudflared ollama
```

### Cortafuegos

```bash
sudo ufw allow OpenSSH
sudo ufw --force enable
```

Solo hace falta SSH. **No abras el 3000 ni el 11434**: el túnel entra por localhost.

---

## 7. Ollama en el servidor

- Servicio: `ollama.service` (`enabled`), API en `http://127.0.0.1:11434`.
- Sin GPU: todo va por CPU (4 núcleos). **Medido en este servidor:**
  `qwen2.5-coder:7b` → **7,1 tok/s** (17 tokens en 2,4 s). La primera carga del modelo
  en frío tarda ~2 minutos (lee 4,7 GB de disco); después queda en RAM y responde al momento.
  Los modelos 3B–4B van bastante más rápido (~12–15 tok/s).
- Para respuestas rápidas del día a día, los proveedores remotos siguen siendo mejores.

### Modelos instalados

| Modelo | Uso | Tamaño aprox. |
|---|---|---|
| `qwen2.5-coder:7b` | Código | 4,7 GB |
| `qwen2.5-coder:1.5b` | Código ultrarrápido | 1,0 GB |
| `llama3.2:3b` | Chat general rápido | 2,0 GB |
| `gemma3:4b` | General + visión | 3,3 GB |
| `qwen3:8b` | Chat/razonamiento moderno | 5,2 GB |
| `deepseek-r1:8b` | Razonamiento paso a paso | 4,9 GB |

Todos caben en los 24 GB de RAM (la app los marca con **✓ Cabe**).
Candidatos que también caben pero no se descargaron por espacio en disco:
`qwen2.5:7b` (4,7 GB), `mistral:7b` (4,4 GB), `llava:7b` (4,7 GB), `qwen2.5vl:7b` (6 GB),
`qwen2.5-coder:14b` (9 GB), `phi4:14b` (9,1 GB).

### Añadirlos a la app

⚙ **Ajustes → Proveedores → preset "Ollama (Local)"**
(base `http://127.0.0.1:11434/v1`, sin clave) → Añadir.

### Comandos

```bash
ollama list                      # modelos instalados
ollama pull <modelo>             # descargar
ollama rm <modelo>               # borrar (libera disco)
ollama ps                        # qué está cargado ahora
ollama run llama3.2:3b "hola"    # prueba rápida (Ctrl+D para salir)
df -h /                          # espacio libre
```

---

## 8. Copias de seguridad

Los datos importantes son **solo** `/var/lib/ai-hub` (usuarios, códigos, vault, ajustes).

```bash
# Crear copia en el servidor
sudo tar czf ~/aihub-backup-$(date +%F).tar.gz -C /var/lib ai-hub

# Traerla al PC
scp -i "C:\Proyectos\ssh-key-2026-11-29.key" ubuntu@130.110.100.145:~/aihub-backup-*.tar.gz .
```

Restaurar:

```bash
sudo systemctl stop ai-hub-web
sudo tar xzf aihub-backup-FECHA.tar.gz -C /var/lib
sudo chown -R ubuntu:ubuntu /var/lib/ai-hub
sudo systemctl start ai-hub-web
```

---

## 9. Si algo deja de funcionar

| Síntoma | Qué mirar |
|---|---|
| Error 1033 | `cloudflared tunnel list` (conexiones) y DNS del hostname |
| Error 502/530 | `systemctl status ai-hub-web`, `curl localhost:3000` |
| Pantalla negra | `node --check public/app.js`, consola del navegador |
| "No se puede conectar con Ollama" | `systemctl status ollama`, `ollama list` |
| El chat no responde nunca (sin error) | `journalctl -u ollama -n 40`: si no hay `POST /api/chat`, revisar que el servidor no aborte con `req.on("close")` (debe usarse `res.on("close")`); ver commit `eaf5820` |
| Tras reiniciar la VM | `systemctl is-active ai-hub-web cloudflared ollama` |
| Disco lleno | `df -h /`, `sudo bash scripts/clean-disk.sh`, `ollama rm <modelo>` |

---

## 10. Archivos de referencia del repo

| Archivo | Para qué |
|---|---|
| `DEPLOY.md` | Guía de despliegue (Docker, Linux, Oracle, Raspberry Pi) |
| `Dockerfile` / `docker-compose.yml` | Despliegue alternativo en contenedor |
| `install.sh` | Instalador para Linux (systemd) |
| `scripts/auto-update.sh` / `scripts/install-autoupdate.sh` | Auto-actualización desde GitHub (`systemd` / `cron`) |
| `scripts/clean-disk.sh` | Limpieza segura de temporales, logs, cachés/paquetes npm y parciales de Ollama |
| `iniciar.cmd` | Lanzador local del PC (web + túnel) |
| `Iniciar_Ollama.bat` | Arranca Ollama en el PC sin Vulkan |
| `Subir_A_GitHub.bat` / `Actualizar_Desde_GitHub.bat` | Sincronización con GitHub |
| `MEMORIA_DESPLIEGUE.md` | Este documento |

---

## 11. Novedades recientes (1.14.9 → 1.14.20)

- **1.14.9** — Motor por proveedor (`chat` / `files` / `agent` / `multimodal`) y casilla
  «Llamada directa» para que el navegador hable con Ollama del PC (`http://127.0.0.1:11434`)
  sin pasar por el servidor. El servidor responde `{direct:true, base_url}` cuando
  `client_direct` está activo y la base es local.
- **1.14.10** — Corregido el error `Unexpected token 'd', "data: {...}" is not valid JSON`:
  el cliente ya no hace `res.json()` sobre respuestas `text/event-stream`. El modo directo
  usa el endpoint compatible OpenAI `/v1/chat/completions`.
- **1.14.11** — Corregido que `normalizeVault` descartaba `engine` y `client_direct` al
  recargar/sincronizar (la llamada directa se perdía). El formulario de edición de proveedor
  ahora indica «Clave guardada» cuando existe y solo borra la clave si se marca
  explícitamente «Borrar la clave guardada»; guardar con el campo vacío conserva la clave.
  Se limpian además los `.tmp` huérfanos de escrituras antiguas de la bóveda.
- **1.14.12** — En llamada directa el catálogo del proveedor Ollama se lee del
  **Ollama del PC** (`/api/tags` desde el navegador), no del servidor. Así solo se
  ofrecen modelos realmente instalados y se evita el error
  `model '...' not found`. Si el modelo elegido desaparece, la app elige otro
  automáticamente. Mensaje de error 404 más claro con el `ollama pull` sugerido.
- **1.14.13** — **Motores reales por proveedor**: el motor ya no es solo una etiqueta.
  - `files`: el modelo usa únicamente `list_files` y `read_file` (solo lectura del proyecto).
  - `agent`: activa las herramientas de lectura/escritura sin depender del check manual.
  - `multimodal`: desactiva las herramientas y prioriza adjuntos de imagen.
  - `chat`: mantiene el comportamiento anterior (check «Acceso a archivos» manual).
  El servidor filtra las herramientas permitidas por motor, de modo que `files` no puede
  escribir aunque el modelo lo intente. La UI ajusta los botones de adjuntar, el check de
  proyecto y el texto de ayuda según el motor; con llamada directa no hay acceso a proyectos.
  En Ajustes, cada proveedor muestra su motor y si es «directo».
- **1.14.14** — **Carpetas del PC**: el explorador de proyectos permite abrir una
  carpeta local con la File System Access API (Chrome/Edge). El permiso se guarda en
  IndexedDB (`local_projects`) y la carpeta aparece en el explorador con 🖥.
  - Motor `files`: el agente solo lista y lee (`list_files`, `read_file`).
  - Motor `agent`: además crea y edita archivos (`write_file`, `replace_in_file`).
  - El bucle de herramientas se ejecuta **en el navegador** sobre el disco local; los
    archivos no se suben al servidor. Para proveedores en la nube, el navegador pide
    una ronda al endpoint `/api/chat/tool-step`, ejecuta la herramienta y reenvía el
    resultado; el servidor nunca toca el disco del usuario.
  - Con Ollama en llamada directa el bucle también funciona (endpoint compatible OpenAI).
  - El motor `chat` no usa la carpeta: hay que elegir `Archivos` o `Agente`.
- **1.14.15** — El agente de carpeta ya no encadena modelos cuando el proveedor
  rechaza la petición por un límite de cuenta:
  - Detecta la restricción de OpenCode («Free models work in OpenCode»): sus modelos
    `free` solo valen dentro de su app y por API responden 429. Se muestra un aviso
    claro en vez de cambiar de modelo tres veces.
  - Detecta saldo/cuota de cuenta (`insufficient_quota`, sin saldo) como límite
    definitivo y no reintenta con otro modelo del mismo proveedor.
  - El agente de carpeta hace varias peticiones por respuesta, así que los modelos
    gratuitos con poco límite pueden agotarse a la primera. Probado con Groq
    `openai/gpt-oss-120b` (gratis y con soporte de herramientas).
- **1.14.16** — Orden visual del agente de carpeta: las líneas de herramientas
  (`list_files`, `read_file`, …) se muestran **antes** de la respuesta. Antes la
  burbuja del asistente se creaba primero y el registro quedaba debajo.
- **1.14.17** — Solo se muestran los modelos que se pueden usar desde la app:
  - **OpenCode Zen**: sus modelos `free` solo funcionan dentro de la app de OpenCode
    (por API responden 429), así que se ocultan del catálogo. Si el proveedor se queda
    sin modelos usables, se explica con un error claro al actualizar.
  - Se filtran también en la caché antigua del navegador y en el servidor, para que no
    reaparezcan al recargar sin actualizar el catálogo.
  - Se descartan endpoints que no son de chat (audio, `realtime`, TTS, `guard`,
    moderación, embeddings…) y que antes aparecían y fallaban al usarlos.
  - El selector de proveedores ya no muestra proveedores con 0 modelos usables.
- **1.14.18** — Motor automático por proveedor:
  - Cada preset trae su motor recomendado: `agent` para los LLM actuales (Ollama,
    OpenRouter, OpenAI, Gemini, Groq, DeepSeek, Mistral, Together, Cerebras, etc.) y
    `chat` para APIs sin herramientas (Perplexity).
  - Al añadir un proveedor, el formulario coloca solo el motor y marca «Solo gratuitos»
    únicamente si el proveedor tiene tier gratis (OpenRouter, Ollama, Gemini, Groq,
    Cerebras, SambaNova). Para los de pago (OpenAI, DeepSeek, OpenCode…) no se filtra.
  - «Llamada directa» solo se marca sola cuando la URL es local (Ollama del PC).
  - Migración única: los proveedores ya añadidos que se quedaron en «chat» reciben el
    motor de su preset al cargar la app (se puede cambiar a mano en Editar).
  - El desplegable de proveedores muestra «· gratis» en los que tienen modelos gratuitos.
- **1.14.19** — La migración de motores espera a tener la lista de presets; si no
  está disponible, reintenta en la siguiente carga en vez de dejar los proveedores en «chat».
- **1.14.20** — Significado de cada motor visible en la app:
  - Al elegir el motor en Añadir/Editar proveedor aparece debajo qué hace exactamente
    (Chat, Archivos, Agente o Multimodal) y se actualiza al cambiar la opción.
  - Al seleccionar el proveedor en el menú superior se muestra su motor y el significado
    en el tooltip; el panel del modelo seleccionado incluye el motor y su explicación.
  - La tabla de proveedores de Ajustes muestra el motor con su significado al pasar el ratón.

### Modo directo (Ollama del PC)

1. En el PC, permitir el origen de la web y reiniciar Ollama:
   ```bat
   setx OLLAMA_ORIGINS https://aistudio.marinweb.org
   ```
   (o `*` para pruebas). Cerrar Ollama de la bandeja y volver a abrirlo.
2. En AI Hub → Ajustes → proveedor Ollama → marcar **Llamada directa** y guardar.
3. El navegador llama a `http://127.0.0.1:11434/v1/chat/completions`. Chrome trata
   `127.0.0.1` como origen de confianza, así que no hay bloqueo de contenido mixto.
4. Si falla, revisar que Ollama escuche en `127.0.0.1:11434` y que `OLLAMA_ORIGINS`
   incluya el dominio exacto (con `https://`).
