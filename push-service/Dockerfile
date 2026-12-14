FROM node:24-alpine

WORKDIR /app

RUN mkdir -p /data /secrets && chown -R node:node /app /data /secrets

COPY package.json ./
COPY src ./src

USER node

EXPOSE 4100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:4100/health >/dev/null || exit 1

CMD ["node", "src/server.mjs"]
