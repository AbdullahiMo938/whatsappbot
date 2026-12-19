# WhatsApp bot container: Node + the Chrome build that matches the bundled
# Puppeteer version (the same Chrome the bot uses on a PC). Debian's chromium
# package is installed only for its system libraries; its newer Chromium
# authenticates but never reaches "ready" with whatsapp-web.js 1.34.
# The login session and SQLite database live in the /data volume, so they
# survive rebuilds and restarts.

# --- dashboard: build the React frontend into frontend/dist ------------------
FROM node:24-bookworm-slim AS dashboard
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/
RUN npm ci --workspace frontend --include-workspace-root=false --ignore-scripts
COPY frontend ./frontend
RUN npm run build --workspace frontend

# --- backend: production dependencies + native modules (better-sqlite3) -----
FROM node:24-bookworm-slim AS build
ENV PUPPETEER_CACHE_DIR=/opt/puppeteer
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/
RUN npm ci --omit=dev --workspaces=false && npm cache clean --force \
 && node -e "new (require('better-sqlite3'))(':memory:')" \
 && npx --no-install puppeteer browsers install chrome

# --- runtime stage ----------------------------------------------------------
FROM node:24-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium fonts-liberation fonts-noto-color-emoji ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    PUPPETEER_CACHE_DIR=/opt/puppeteer \
    HOST=0.0.0.0 \
    PORT=3000 \
    TIMEZONE=Europe/London \
    WA_AUTH_PATH=/data/wwebjs_auth \
    DATABASE_PATH=/data/bot.db \
    WA_TERMINAL_QR=true \
    WA_CLEAR_BROWSER_LOCKS=true \
    WA_AUTH_TIMEOUT_MS=180000

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /opt/puppeteer /opt/puppeteer
COPY --from=dashboard /app/frontend/dist ./frontend/dist
COPY package.json 7pmbot.js ./
COPY backend ./backend
COPY config ./config

USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=60s --timeout=10s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "backend/src/index.js"]
