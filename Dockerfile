# AI Hub Web - Dockerfile
# Uso: docker build -t ai-hub-web . && docker run -p 3000:3000 -v ai-hub-data:/data ai-hub-web

FROM node:22-slim

# Instalar dependencias del sistema
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Crear directorio de trabajo
WORKDIR /app

# Copiar archivos de dependencias
COPY package.json package-lock.json ./

# Instalar dependencias
RUN npm ci --omit=dev

# Copiar código fuente
COPY server.ts tsconfig.json ./
COPY src/ ./src/
COPY public/ ./public/

# Crear directorio de datos
RUN mkdir -p /data

# Variables de entorno por defecto
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV AIHUB_DATA_DIR=/data

# Exponer puerto
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/ || exit 1

# Comando de inicio
CMD ["node", "server.ts"]