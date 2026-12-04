# Run the APK Builder server on Windows

The installer sets up the server on a 64-bit Windows 10/11 PC or Windows Server 2019+.
It publishes the server on your domain through a free **Cloudflare Tunnel**. You don't open
ports, buy certificates, or change IIS or other websites on the machine.

The machine must stay on and awake: Gemini can only build apps while it runs. A home
PC works. A small Windows VPS is better for 24/7 use.

> Shared web hosting (cPanel, Plesk, HostGator and similar) **cannot** run this server.
> It needs Java, the Android SDK, a program that keeps running, and about 3 GB of RAM per build.

## Try it on your laptop first (no server, no domain)

If Node.js 22+ and Java 17+ are installed, run this from the project folder in a normal PowerShell window:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\windows\try-local.ps1
```

It builds and starts the server from the project folder and opens a temporary free HTTPS address
(`https://<random-words>.trycloudflare.com`). You don't need a Cloudflare account. The script prints the server
address, access key, and MCP URL to use in the phone app and Gemini, exactly as described below.
The address changes each time you start the script, and the server runs only while the window stays open.
Press **Ctrl+C** to stop.

No Gemini yet? After connecting the phone, copy the **Token URL** from Connect → Advanced in the phone app.
Then run this from the project folder to send a sample app to the phone's Builds list:
`corepack pnpm --filter @workspace/scripts run send-sample -- "<token URL>"`

`-LocalOnly` skips the public address. The phone and Gemini can't reach the server then, but the printed
smoke-test command can: it signs in like Gemini and builds a real APK.

## What you need

- Administrator rights on the machine, internet access, 4 GB of free RAM (8 GB is better), and 10 GB of free disk.
- A domain of your own whose DNS is managed by Cloudflare (the free plan is enough). This guide writes it as `gemini.example.com`; use your own everywhere.

## Install

1. Copy `gemini-apk-builder-server.zip` to the machine and extract it, for example to `Downloads`.
2. Open **PowerShell as administrator** (Start → type PowerShell → right-click → Run as administrator).
3. Run, using your own domain:

   ```powershell
   cd "$env:USERPROFILE\Downloads\gemini-apk-builder-server"
   powershell -ExecutionPolicy Bypass -File .\deploy\windows\install.ps1 -Domain gemini.example.com
   ```

4. A browser window opens for Cloudflare. Sign in, choose your domain, and click **Authorize**.
5. Wait. The script downloads its own Node.js and Java, builds the server, and starts it as a background task that also runs after a reboot. It creates the tunnel and the DNS record `gemini.example.com`, then runs a full test that includes a real APK build. The first build downloads the Android SDK and takes 5–10 minutes.
6. At the end it prints the **server address**, the **server access key**, and the **MCP URL**. They are also saved in `C:\GeminiApkBuilder\config\CONNECTION-INFO.txt`.

Everything lives in `C:\GeminiApkBuilder` (`app`, `runtime`, `data`, `config`, `logs`).

## Connect the phone and Gemini

1. Install `gemini-apk-builder.apk` on your Android phone. Android asks you to allow installing apps from your browser or file manager; allow it.
2. In the app, open **Gemini MCP**, enter the server address and access key, tap **Save and check server**, then **Connect this phone**.
3. On a computer (or the phone's browser), open **gemini.google.com → Settings → Connected apps → Add a custom app**. Paste the MCP URL (`https://gemini.example.com/mcp`) and continue.
4. Gemini opens an **APK Builder** page. In the phone app, tap **Get pairing code** and type the code into that page. The connection then appears under **Connected AI apps**.
5. In Gemini (web or phone), ask for example: *"Using APK Builder, make me an Android app that tracks my water intake."* When the build finishes, open **Builds** in the phone app and tap **Install**.

Gemini custom apps currently need a personal Google account, **Keep Activity** turned on, and a supported country and plan (Google lists the US, age 18+). Claude and ChatGPT can use the same MCP URL. For MCP clients without sign-in, such as Gemini CLI, use the token URL under **Advanced** in the phone app.

## Day-to-day

| Task | Command (PowerShell as administrator) |
|---|---|
| Restart after editing `config\api.env` | `powershell -ExecutionPolicy Bypass -File C:\GeminiApkBuilder\app\deploy\windows\restart.ps1` |
| Update to a newer version | Extract the new zip and run `install.ps1` from it again (the key and data are kept) |
| Test the server again | `cd C:\GeminiApkBuilder\app; ..\runtime\node\node.exe ..\runtime\node\node_modules\corepack\dist\corepack.js pnpm --filter @workspace/scripts run smoke -- --server https://gemini.example.com --key <access key>` |
| Remove the background tasks | `powershell -ExecutionPolicy Bypass -File C:\GeminiApkBuilder\app\deploy\windows\uninstall.ps1` (add `-DeleteFiles` to delete everything) |

Settings in `config\api.env` you may change: `BUILDS_PER_DAY` (40), `MAX_QUEUED_BUILDS` (20),
`BUILD_TIMEOUT_MINUTES` (15), `APK_RETENTION_DAYS` (30). Changing `SERVER_ACCESS_KEY` doesn't affect
phones that are already connected; it only applies to new connections.

## If something goes wrong

- **Logs** are in `C:\GeminiApkBuilder\logs`: `server.out.log` (requests and builds), `server.err.log` (crashes), `tunnel.err.log` (Cloudflare), and `*.supervisor.log` (restarts).
- **The server did not start** because of a permission error: run the installer again with `-RunAs System`.
- **Gemini cannot connect, or the test gets HTTP 403 through the domain**: Cloudflare security features can block Google's servers. In the Cloudflare dashboard for your domain, open **Security → Bots** and turn off **Bot Fight Mode**, or add a WAF custom rule that skips security checks for the host `gemini.example.com`. Also make sure **Under Attack Mode** is off.
- **Gemini says the server does not support automatic registration**: Gemini's sign-in redirect host was refused. Look in `server.out.log` for `OAuth registration rejected a redirect URI`, add that host to `OAUTH_REDIRECT_HOSTS=` in `config\api.env` (comma-separated), and restart.
- **A build fails with a Java or SDK error**: delete `C:\GeminiApkBuilder\data\android-sdk` and restart. It is downloaded again on the next build.

## Use a tunnel from the Cloudflare dashboard instead

You can create the tunnel in **Cloudflare Zero Trust → Networks → Tunnels** instead of signing in from the script:

1. Create a tunnel there and copy its token.
2. Add the public hostname `gemini.example.com` → `HTTP` → `localhost:8080`.
3. Run the installer with `-TunnelToken <token>`.

To publish the server with another reverse proxy, such as IIS with ARR, instead of Cloudflare, use `-SkipTunnel` and
proxy **all paths** of `https://gemini.example.com` to `http://127.0.0.1:8080`.
