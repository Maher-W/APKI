# Gemini APK Builder

Ask an AI for an Android app and get an APK you can install. The AI writes the app; this project compiles it, sends the compiler errors back so the AI can fix them, and hands you the APK.

There are two ways to use it:

| | **AI tools on your computer** | **Gemini on your phone** |
|---|---|---|
| Works with | Claude Code, OpenCode, Antigravity (`agy`), Gemini CLI, Codex | Gemini (gemini.google.com), and other AI apps with custom MCP connectors |
| You need | Node.js and Git | A server with your own domain, and the phone app |
| The APK | Saved in `Downloads/apk-builder` | Installed with one tap from the phone app |
| Guide | [`local/README.md`](local/README.md) | [Set up a server](#set-up-a-server) |

## AI tools on your computer (no server or domain)

```bash
git clone https://github.com/Maher-W/apk_gemini.git
cd apk_gemini
node local/setup.mjs --add claude
```

Instead of `claude`, use the tool you have: `opencode`, `antigravity`, `gemini`, `codex`, or `all`. Restart the tool and ask: *"Build me an Android app with a tip calculator."*

Or paste this into your AI tool and let it do the setup:

> Set up the APK Builder MCP server for me. Clone https://github.com/Maher-W/apk_gemini.git into a folder that will stay (for example my home folder), then run `node local/setup.mjs --add <tool>` inside it, where `<tool>` is the one you are: claude, opencode, antigravity, gemini, or codex. Tell me when it's done and whether I need to restart you.

Details, folders, and troubleshooting: [`local/README.md`](local/README.md).

## Gemini on your phone

```
Gemini ──(MCP + OAuth)──▶ your server (gemini.example.com) ──▶ APK
                                                        │
Phone app ◀──────────── download, then Android's installer
```

### Install the phone app

**[Download the phone app (APK)](https://github.com/Maher-W/apk_gemini/releases/latest/download/gemini-apk-builder.apk)**. All versions are on the [Releases](https://github.com/Maher-W/apk_gemini/releases) page.

1. Open the downloaded file on your Android phone (Android 7 or newer). If Android asks, allow installing apps from your browser or file manager.
2. Open **Gemini APK Builder** → **Connect**. Enter your server address and access key, tap **Save and check server**, then tap **Connect this phone**.
3. Tap **Get pairing code**. You type this code when you add the server to Gemini.

You can also build the app yourself with [`deploy/phone/build-apk.ps1`](deploy/phone/build-apk.ps1).

### Set up a server

0. **Just trying it?** Run `deploy\windows\try-local.ps1` on a Windows laptop. It starts the server with a temporary HTTPS address, so you don't need a VPS or a domain.
1. **Server.** With Coolify (Ubuntu), see [`deploy/coolify/README.md`](deploy/coolify/README.md); it needs no commands. On Windows, see [`deploy/windows/README.md`](deploy/windows/README.md): one command, with a Cloudflare Tunnel for HTTPS. On Linux without Coolify, see [`deploy/self-host/README.md`](deploy/self-host/README.md).
2. **Phone app.** [Install it](#install-the-phone-app) and connect it to your server.
3. **Gemini.** On gemini.google.com, go to **Settings → Connected apps → Add a custom app**. Paste `https://<your domain>/mcp`, then enter the pairing code from the phone app.

## What it can build

Native Android apps in Kotlin (Jetpack Compose) or Java. Flutter, React Native, and iOS projects are not supported. The MCP tool `get_android_build_guide` lists the exact libraries and rules.

| Part | Folder |
|---|---|
| Server: MCP endpoint, OAuth sign-in, Android build worker | `artifacts/api-server` |
| Connector for AI tools on your computer | `local` |
| Phone app (Expo / React Native) | `artifacts/gemini-apk-builder` |
| Shared database schema and API contract | `lib/db`, `lib/api-spec` |
| End-to-end tests (`smoke` for a server, `local-test` for the connector) | `scripts/src` |

## Security in short

- On a server, pairing a phone requires the server's access key. An AI app gets access only after you type a one-time pairing code into its sign-in page.
- The local connector listens only on `127.0.0.1`, so other computers can't reach it.
- Submitted code can add only sources, resources, and assets. The builder writes the Gradle files and the manifest, and permissions come from an allowlist.
- Phones can disconnect any AI app or revoke everything. Android still asks before installing any APK.

Details: [`threat_model.md`](threat_model.md).
