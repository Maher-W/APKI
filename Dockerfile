# Gemini APK Builder server: MCP endpoint, OAuth sign-in, and the Android build worker.
# Used by Coolify (see deploy/coolify/README.md) or any Docker host. Needs an x86_64
# (amd64) server: Google's Android build tools for Linux are published for x86_64.
FROM node:24-bookworm-slim

# Java 17 for Gradle, fonts for drawing launcher icons, curl for health checks,
# and gosu to drop root privileges.
# The man1 folder works around the OpenJDK package's post-install step on slim images.
RUN mkdir -p /usr/share/man/man1 \
  && apt-get update \
  && apt-get install -y --no-install-recommends openjdk-17-jdk-headless fontconfig fonts-dejavu-core ca-certificates curl gosu \
  && rm -rf /var/lib/apt/lists/*

ENV CI=true \
  COREPACK_ENABLE_DOWNLOAD_PROMPT=0

WORKDIR /app
COPY . .
RUN corepack enable \
  && pnpm install --frozen-lockfile --store-dir /tmp/pnpm-store \
    --filter "@workspace/api-server..." --filter "@workspace/scripts..." \
  && pnpm --filter @workspace/api-server run build \
  && rm -rf /tmp/pnpm-store \
  && chmod +x /app/deploy/docker/entrypoint.sh \
  && mkdir -p /data && chown node:node /data

# Everything the server writes lives in /data: the database, APKs, the Android SDK,
# Gradle caches, and the debug signing key. Mount a persistent volume there.
ENV NODE_ENV=production \
  PORT=8080 \
  HOST=0.0.0.0 \
  DATA_DIR=/data

WORKDIR /app/artifacts/api-server
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/healthz || exit 1

ENTRYPOINT ["/app/deploy/docker/entrypoint.sh"]
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
