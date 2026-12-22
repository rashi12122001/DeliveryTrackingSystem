FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/second-knock.db
COPY package.json package-lock.json ./
RUN apk add --no-cache su-exec && npm ci --omit=dev && mkdir /data
COPY src ./src
COPY public ./public
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s CMD wget -qO- http://127.0.0.1:${PORT:-8080}/healthz || exit 1
# Hosts mount the disk as root, so ownership is fixed at start and the app then runs without root.
CMD ["sh", "-c", "chown -R node:node /data && exec su-exec node node --disable-warning=ExperimentalWarning src/main.ts"]
