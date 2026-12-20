# syntax=docker/dockerfile:1

# ---- web: build the React PWA ----
FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---- server deps ----
# better-sqlite3 and sharp ship prebuilt musl binaries, so no compiler is needed.
FROM node:22-alpine AS server-deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# ---- runtime ----
FROM node:22-alpine
RUN apk add --no-cache exiftool tini tzdata
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    PHOTOS_DIR=/photos \
    WEB_DIR=/app/web/dist
WORKDIR /app
COPY --from=server-deps /app/server/node_modules ./server/node_modules
COPY server/ ./server/
COPY --from=web /app/web/dist ./web/dist
RUN mkdir -p /data /photos && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server/src/index.js"]
