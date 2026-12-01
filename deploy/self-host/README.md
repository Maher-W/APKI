# Self-host the Gemini APK Builder server on Linux

This guide runs the MCP endpoint and the Android APK builder on an Ubuntu or Debian VPS.
If the server runs **Coolify**, use [`deploy/coolify`](../coolify/README.md) instead; it deploys from GitHub with no commands. For Windows (a PC or a Windows VPS), use [`deploy/windows`](../windows/README.md).
It has a one-command installer.

> Shared web hosting (cPanel, Plesk, HostGator and similar) cannot run this server.
> It needs Java, the Android SDK, a long-running process, and about 3 GB of RAM per build.

## What you need

- Ubuntu or Debian on x86_64 or arm64, with at least 2 vCPU, 4 GB RAM, and 20 GB of free disk (4 vCPU and 8 GB RAM recommended). On arm64, also install the emulated `aapt2` (below).
- A domain name. Either point it at the VPS with HTTPS through Nginx (option A), or keep its DNS on Cloudflare and use a Cloudflare Tunnel (option B, no open ports or certificates).
- Node.js 22 or newer (24 recommended), Java 17 (`openjdk-17-jdk-headless`), and outbound internet access. The Android SDK is downloaded on the first build.
- No database server: the server uses an embedded PostgreSQL (PGlite) stored in `DATA_DIR`. Set `DATABASE_URL` only if you want an external PostgreSQL.

## 1. Copy the project to the server

On your computer, from the project root (after committing):

```bash
bash deploy/self-host/package-server.sh
```

Upload `generated-artifacts/gemini-apk-builder-server.tar.gz` to the VPS and unpack it:

```bash
sudo useradd --system --create-home --home-dir /home/gemini-apk-builder \
  --shell /usr/sbin/nologin gemini-apk-builder
sudo mkdir -p /opt/gemini-apk-builder /var/lib/gemini-apk-builder
sudo tar -xzf gemini-apk-builder-server.tar.gz -C /opt/gemini-apk-builder --strip-components=1
sudo chown -R gemini-apk-builder:gemini-apk-builder /var/lib/gemini-apk-builder
```

## 2. Install and build

```bash
sudo apt-get install -y openjdk-17-jdk-headless
cd /opt/gemini-apk-builder
sudo corepack enable
sudo pnpm install --frozen-lockfile --filter "@workspace/api-server..." --filter "@workspace/scripts..."
sudo pnpm --filter @workspace/api-server run build
```

`package.json` pins the pnpm version, and corepack downloads it.

**ARM64 servers only.** Google publishes `aapt2` (the tool that compiles app resources)
only for x86_64 Linux, so install Google's copy with QEMU emulation. The server finds
`/opt/aapt2/aapt2` by itself. These are the same steps the Dockerfile runs:

```bash
sudo dpkg --add-architecture amd64 && sudo apt-get update
sudo apt-get install -y --no-install-recommends qemu-user libc6:amd64 libgcc-s1:amd64 unzip
V=9.0.1-14304508
curl -fsSL -o /tmp/aapt2.jar "https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/$V/aapt2-$V-linux.jar"
echo "ab04484e27480404a32df818c1da12bebaceadab4895f50880153dfaad84e748  /tmp/aapt2.jar" | sha256sum -c -
sudo mkdir -p /opt/aapt2
unzip -p /tmp/aapt2.jar aapt2 | sudo tee /opt/aapt2/aapt2-x86_64 > /dev/null
printf '#!/bin/sh\nexec qemu-x86_64 /opt/aapt2/aapt2-x86_64 "$@"\n' | sudo tee /opt/aapt2/aapt2 > /dev/null
sudo chmod 755 /opt/aapt2/aapt2 /opt/aapt2/aapt2-x86_64
/opt/aapt2/aapt2 version
```

## 3. Configure and start the service

```bash
sudo mkdir -p /etc/gemini-apk-builder
sudo install -o root -g gemini-apk-builder -m 640 \
  deploy/self-host/api.env.example /etc/gemini-apk-builder/api.env
openssl rand -base64 24        # use the output as SERVER_ACCESS_KEY
sudoedit /etc/gemini-apk-builder/api.env
```

Set `PUBLIC_BASE_URL` to your HTTPS origin (for example `https://gemini.example.com`) and
`SERVER_ACCESS_KEY` to the generated key. Keep `HOST=127.0.0.1`. The database tables are
created automatically on the first start.

```bash
sudo install -m 644 deploy/self-host/gemini-apk-builder-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gemini-apk-builder-api
curl -fsS http://127.0.0.1:8080/api/healthz     # {"status":"ok"}
```

## 4a. Publish with Nginx and HTTPS

Point the domain's DNS A/AAAA record at the VPS. Get a certificate (for example with
certbot). Then install `nginx.example.conf` with your domain filled in. It proxies **every path**
to the API: `/api`, `/mcp`, `/oauth`, and `/.well-known` are all needed. Expose only ports 80 and 443.

## 4b. Or publish with a Cloudflare Tunnel

With the domain's DNS on Cloudflare, nothing needs to be opened on the VPS:

```bash
# install cloudflared from https://pkg.cloudflare.com, then:
cloudflared tunnel login
cloudflared tunnel create gemini-apk-builder
cloudflared tunnel route dns gemini-apk-builder gemini.example.com
```

Create `/etc/cloudflared/config.yml` with the tunnel id, its credentials file, and an ingress rule
`gemini.example.com → http://127.0.0.1:8080`. Then run `sudo cloudflared service install`.

## 5. Test everything

```bash
cd /opt/gemini-apk-builder
pnpm --filter @workspace/scripts run smoke -- --server https://gemini.example.com --key <SERVER_ACCESS_KEY>
```

The test goes through the same OAuth sign-in Gemini uses and builds a real APK. The first build
downloads the Android SDK and Gradle libraries (5–10 minutes). Later builds take under a minute.

## 6. Connect the phone app and Gemini

1. In the phone app, open **Gemini MCP**, enter the server address and access key, tap **Save and check server**, then **Connect this phone**.
2. On gemini.google.com: **Settings → Connected apps → Add a custom app**. Paste `https://gemini.example.com/mcp`, and enter the pairing code from the phone app when the APK Builder page asks for it.
3. Ask Gemini for an Android app. Finished APKs appear under **Builds** in the phone app.

## Operations

```bash
sudo journalctl -u gemini-apk-builder-api -f
sudo systemctl restart gemini-apk-builder-api
```

Optional settings in `api.env`: `BUILDS_PER_DAY` (40 per phone), `MAX_QUEUED_BUILDS` (20),
`BUILD_TIMEOUT_MINUTES` (15), `APK_RETENTION_DAYS` (30), and `OAUTH_REDIRECT_HOSTS` (extra
sign-in redirect hosts to trust, comma-separated). Back up `DATA_DIR`: it holds the database,
the APKs, and the debug signing key that lets new builds install over older ones.
