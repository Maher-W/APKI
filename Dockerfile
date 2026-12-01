# Gemini APK Builder server: MCP endpoint, OAuth sign-in, and the Android build worker.
# Used by Coolify (see deploy/coolify/README.md) or any Docker host. Runs on x86_64
# (Intel/AMD) and on ARM64 servers.
FROM node:24-bookworm-slim

# Java 17 for Gradle, fonts for drawing launcher icons, curl for health checks,
# and gosu to drop root privileges.
# The man1 folder works around the OpenJDK package's post-install step on slim images.
RUN mkdir -p /usr/share/man/man1 \
  && apt-get update \
  && apt-get install -y --no-install-recommends openjdk-17-jdk-headless fontconfig fonts-dejavu-core ca-certificates curl gosu \
  && rm -rf /var/lib/apt/lists/*

# ARM64 servers: Google publishes aapt2 (the tool that compiles app resources) only
# for x86_64 Linux. On other processors, run Google's own aapt2 through QEMU
# user-mode emulation, with the x86_64 C library it needs. The builder points the
# Android Gradle plugin at /opt/aapt2/aapt2. The version must match the plugin in
# artifacts/api-server/android-template (AGP 9.0.1); the SHA-256 is of Google's jar.
ARG AAPT2_VERSION=9.0.1-14304508
ARG AAPT2_SHA256=ab04484e27480404a32df818c1da12bebaceadab4895f50880153dfaad84e748
RUN if [ "$(dpkg --print-architecture)" != "amd64" ]; then \
    dpkg --add-architecture amd64 \
    && apt-get update \
    && apt-get install -y --no-install-recommends qemu-user libc6:amd64 libgcc-s1:amd64 unzip \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/aapt2 \
    && curl -fsSL -o /tmp/aapt2.jar "https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/${AAPT2_VERSION}/aapt2-${AAPT2_VERSION}-linux.jar" \
    && echo "${AAPT2_SHA256}  /tmp/aapt2.jar" | sha256sum -c - \
    && unzip -p /tmp/aapt2.jar aapt2 > /opt/aapt2/aapt2-x86_64 \
    && rm /tmp/aapt2.jar \
    && chmod 755 /opt/aapt2/aapt2-x86_64 \
    && printf '#!/bin/sh\nexec qemu-x86_64 /opt/aapt2/aapt2-x86_64 "$@"\n' > /opt/aapt2/aapt2 \
    && chmod 755 /opt/aapt2/aapt2 \
    && /opt/aapt2/aapt2 version; \
  fi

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
