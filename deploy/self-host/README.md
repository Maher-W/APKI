# Self-host the Gemini APK Builder server

This bundle runs the existing MCP endpoint and Android APK builder on your Linux VPS. It does not include the Expo phone app; the phone app can be pointed at this server from **Gemini MCP → Build server**.

## What you need

- Ubuntu or Debian on **x86_64 / amd64**. The current Android CLI bootstrap downloads Google's Linux x86_64 CLI.
- A public domain name pointed at the VPS, with HTTPS/TLS enabled.
- Node.js 22 LTS, pnpm 10, Java 17, PostgreSQL, and Nginx.
- At least 2 vCPU and 4 GB RAM for one build at a time; 4 vCPU, 8 GB RAM, and 20 GB of free disk is a better starting point. The Android SDK is downloaded on the first build and uses additional disk space.
- Outbound internet access so the server can download Google's Android CLI and SDK packages.

The service accepts native Android Kotlin/Java source files and builds them with its fixed Gradle template. It deliberately rejects uploaded Gradle/build scripts and Android manifests; do not remove those restrictions to run untrusted generated build scripts.

## 1. Create the server bundle in Replit

From the project root, run:

```bash
bash deploy/self-host/package-server.sh
```

This creates `generated-artifacts/gemini-apk-builder-server.tar.gz`. Upload that archive to the VPS. It contains only the API server, its two shared workspace libraries, the pnpm lock/workspace files, and these deployment instructions—not `node_modules`, the mobile app, or secrets.

## 2. Install VPS prerequisites

Install Node.js 22 LTS, pnpm 10, Java 17, PostgreSQL, and Nginx using the packages and repositories recommended for your Linux distribution. Verify:

```bash
node --version
pnpm --version
java -version
psql --version
```

The Android SDK itself is downloaded automatically on the first build. Allow outbound HTTPS and enough disk for the SDK, Gradle caches, temporary build directories, and APKs.

Create a dedicated service account and unpack the bundle:

```bash
sudo useradd --system --create-home \
  --home-dir /home/gemini-apk-builder \
  --shell /usr/sbin/nologin gemini-apk-builder
sudo mkdir -p /opt/gemini-apk-builder
sudo tar -xzf gemini-apk-builder-server.tar.gz \
  -C /opt/gemini-apk-builder --strip-components=1
sudo mkdir -p /opt/gemini-apk-builder/generated-artifacts
sudo chown -R root:root /opt/gemini-apk-builder
sudo chown -R gemini-apk-builder:gemini-apk-builder \
  /opt/gemini-apk-builder/generated-artifacts
```

Install only the API server and its workspace dependencies:

```bash
cd /opt/gemini-apk-builder
sudo corepack enable
sudo corepack prepare pnpm@10.26.1 --activate
sudo pnpm install --filter @workspace/api-server... --frozen-lockfile
sudo pnpm --filter @workspace/api-server run build
```

## 3. Create PostgreSQL database and configure the service

Create a dedicated database user and database. PostgreSQL prompts for the password:

```bash
sudo -u postgres createuser --pwprompt gemini_apk_builder
sudo -u postgres createdb --owner=gemini_apk_builder gemini_apk_builder
```

Make a protected environment file from the example:

```bash
sudo mkdir -p /etc/gemini-apk-builder
sudo install -o root -g gemini-apk-builder -m 640 \
  /opt/gemini-apk-builder/deploy/self-host/api.env.example \
  /etc/gemini-apk-builder/api.env
sudoedit /etc/gemini-apk-builder/api.env
```

Set `DATABASE_URL` to the new PostgreSQL database, `PUBLIC_BASE_URL` to your HTTPS origin (for example `https://builder.example.com`), and leave `HOST=127.0.0.1` so the API is reachable only through the local reverse proxy. URL-encode any special characters in the database password.

Apply the schema to this **new, dedicated database**:

```bash
sudo -u gemini-apk-builder bash -lc \
  'cd /opt/gemini-apk-builder &&
   set -a &&
   . /etc/gemini-apk-builder/api.env &&
   set +a &&
   pnpm --filter @workspace/db run push'
```

Install and start the systemd service:

```bash
sudo install -o root -g root -m 644 \
  /opt/gemini-apk-builder/deploy/self-host/gemini-apk-builder-api.service \
  /etc/systemd/system/gemini-apk-builder-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now gemini-apk-builder-api
sudo systemctl status gemini-apk-builder-api
```

The service stores APKs and temporary build projects beneath `generated-artifacts/`. Back up PostgreSQL and any APKs you want to keep; temporary project source is removed after a build.

## 4. Put Nginx and HTTPS in front

Point your domain's DNS A/AAAA record to the VPS. Configure Nginx to proxy `/api/` to `http://127.0.0.1:8080`, set `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto: https`, and allow request bodies up to 10 MB. Issue a TLS certificate with Let's Encrypt or your certificate provider. The example Nginx file is `nginx.example.conf`; replace `builder.example.com` with your domain and install it only after the certificate paths exist.

Keep port 8080 private to localhost. Expose only ports 80 and 443 through the firewall. Check that:

```bash
curl -fsS https://builder.example.com/api/healthz
```

returns `{"status":"ok"}`.

## 5. Connect the phone app and Gemini

1. Open the updated phone app and choose **Gemini MCP**.
2. Under **Build server**, enter the public origin, such as `https://builder.example.com`, and save it. Do not append `/api`; the app adds the API path.
3. Create the secure Gemini connection and copy the full MCP URL.
4. Add that URL to Gemini's remote MCP settings.
5. Ask Gemini to create a native Android Kotlin/Java app. The resulting APK appears under **Builds** in the phone app.

Gemini must be able to reach the HTTPS URL from the public internet; a private `192.168.x.x` address will not work for Gemini's remote MCP connection. APK installation still requires Android's confirmation screen.

## Operations

```bash
sudo journalctl -u gemini-apk-builder-api -f
sudo systemctl restart gemini-apk-builder-api
```

The current implementation processes one build at a time and limits each phone connection to 10 builds per 24 hours. Use a persistent disk for `generated-artifacts/` and PostgreSQL. Do not expose the database publicly.
