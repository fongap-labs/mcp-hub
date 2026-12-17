# Self-hosted MCP Hub: the same shared core as the Worker, served over Node HTTP.
FROM node:26-slim

WORKDIR /app

# Runtime-only source: no dev dependencies and no secrets are baked in.
COPY package.json ./
COPY tsconfig.json tsconfig.runtime.json ./
COPY src ./src
COPY migrations ./migrations
COPY runtime ./runtime

ENV MCP_HOST=0.0.0.0 \
    MCP_PORT=8787 \
    MCP_ALLOW_EXTERNAL_BIND=1 \
    MCP_DATABASE_PATH=/data/mcp-hub.db

EXPOSE 8787
VOLUME ["/data"]

# Binding the container interface is explicit; the published host port stays
# loopback (compose.yaml). /admin is protected by the local TOTP session.
CMD ["node", "--experimental-strip-types", "--experimental-sqlite", "runtime/self-hosted/bin.ts", "serve"]
