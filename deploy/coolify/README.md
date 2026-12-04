# Deploy on a Coolify server (Ubuntu)

[Coolify](https://coolify.io) runs apps on your server in Docker and gives them HTTPS
automatically. It builds this project straight from GitHub, so you don't upload files
or type server commands.

Throughout this guide, replace `gemini.example.com` with your own domain.

## What you need

- The Coolify server: Ubuntu on **x86_64 (Intel/AMD) or ARM64**, with at least 4 GB of RAM free for builds (8 GB total recommended) and 15 GB of free disk. Google publishes `aapt2`, the Android tool that compiles app resources, only for x86_64 Linux. On ARM64 the image runs Google's `aapt2` through QEMU emulation, which adds a few seconds to each build.
- A domain or subdomain of your own, such as `gemini.example.com`. These steps use Cloudflare for DNS; any DNS provider works with the same A record.
- This repository on GitHub: the public repository, or your own fork of it.

## 1. Point the domain at the server

In Cloudflare (or your DNS provider), open **your domain → DNS → Records → Add record**:

| Type | Name | IPv4 address | Proxy status |
|---|---|---|---|
| A | `gemini` | your server's public IP | **DNS only** (grey cloud) |

"DNS only" lets Coolify get the HTTPS certificate itself. If you prefer the orange cloud, set
**SSL/TLS → Overview** to **Full (strict)** after the first deploy works.

## 2. Let Coolify read the repository

- **Public repository** (this one, or a public fork): nothing to set up here.
- **Private fork**: in Coolify, open **Sources → + Add → GitHub App**. Follow the wizard and
  install the app on your fork only.

## 3. Create the app

1. **Projects** → choose or create a project → **+ New** → **Public Repository** (paste the
   repository's GitHub URL), or **Private Repository (with GitHub App)** and pick your fork.
2. Branch `main`.
3. **Build Pack: Docker Compose**, compose file `/docker-compose.yaml`, then **Continue**.
4. In the **Domains** field of the `api` service, enter:

   ```
   https://gemini.example.com:8080
   ```

   The `:8080` tells Coolify which port the app listens on inside the container. People still use `https://gemini.example.com`.
5. Under **Environment Variables**, set:

   | Name | Value |
   |---|---|
   | `PUBLIC_BASE_URL` | `https://gemini.example.com` |
   | `SERVER_ACCESS_KEY` | a long random secret (see below) |

   To create a secret on Windows, run this in PowerShell:
   `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 32 | ForEach-Object {[char]$_})`

   Keep this key: the phone app asks for it once.
6. Click **Deploy**. The first deploy builds the image and takes about 5–10 minutes.

## 4. Check it works

- Open `https://gemini.example.com/api/healthz` in a browser. It should show `{"status":"ok"}`.
- From the project folder on your laptop, run the full test. It signs in like Gemini and builds a real APK. The first build downloads the Android SDK (5–10 minutes), and later builds take under a minute:

  ```powershell
  corepack pnpm --filter @workspace/scripts run smoke -- --server https://gemini.example.com --key <SERVER_ACCESS_KEY>
  ```

## 5. Connect the phone and Gemini

1. Phone app → **Connect**: enter `https://gemini.example.com` and the access key, then tap **Save and check server** and **Connect this phone**.
2. On gemini.google.com: **Settings → Connected apps → Add a custom app**. Paste `https://gemini.example.com/mcp`, then enter the pairing code from the phone app when asked.
3. Ask Gemini for an Android app. Install it from **Builds** in the phone app.

After this, nothing needs to change: the container restarts by itself, and the database, APKs,
Android SDK, and signing key stay in the `apk-builder-data` volume across restarts and redeploys.

## Updating

Push changes to GitHub, then click **Redeploy** in Coolify, or turn on automatic deploys. Your
data and the phone connection are kept.

## Troubleshooting

- **Logs**: in Coolify, open the app → **Logs**.
- **`PUBLIC_BASE_URL is required`** in the logs: set the variable (step 3.5) and redeploy.
- **The domain shows 404 or "no available server"**: check that the domain includes `:8080` (step 3.4) and that the deployment is healthy.
- **No HTTPS certificate yet**: make sure the DNS record exists and is **DNS only**, then wait a few minutes.
- **Gemini can't connect while the orange cloud is on**: turn off **Security → Bots → Bot Fight Mode** in Cloudflare, or switch the record to DNS only.
- **Builds fail with `aapt2 ... Syntax error: ")" unexpected`**: the server is ARM64 and runs an older version of this project. Push the latest code and click **Redeploy**.
- **Settings**: you can change `BUILDS_PER_DAY` (40) and `APK_RETENTION_DAYS` (30) under Environment Variables, then redeploy.
- **Memory**: builds run one at a time. A build uses up to about 3.5 GB on a large server, and the build tool frees it 30 minutes after the last build (10 minutes on servers with 5 GB or less). To leave more for other apps on the server, set `GRADLE_MAX_HEAP_MB` to `1536` (a build then stays under about 2.5 GB) and redeploy.
