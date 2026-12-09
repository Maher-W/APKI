# Use APK Builder from AI tools on your computer

Build Android apps by asking an AI coding tool on your own computer. You don't need a server, a domain, or the phone app.

It works with **Claude Code, OpenCode, Antigravity (`agy`), Gemini CLI, and Codex**, and with any other tool that can run a local (stdio) MCP server.

## What you need

- **Node.js 22 or newer** (24 recommended): <https://nodejs.org>
- **Git**, to download the project: <https://git-scm.com>
- About **5 GB of free disk** and 4 GB of free RAM while building
- **Java 17.** Setup uses yours if it finds one, or downloads it for you.

Tested on Windows. macOS and Linux use the same steps. On ARM64 Linux, also see [Troubleshooting](#troubleshooting).

## Set it up (one time)

```bash
git clone https://github.com/Maher-W/apk_gemini.git
cd apk_gemini
node local/setup.mjs --add claude
```

Instead of `claude`, use the name of your tool:

| Tool | Name |
|---|---|
| Claude Code | `claude` |
| OpenCode | `opencode` |
| Antigravity | `antigravity` (or `agy`) |
| Gemini CLI | `gemini` |
| Codex | `codex` |
| Every tool installed on this computer | `all` |

You can add several at once, for example `--add claude,opencode`. Without `--add`, setup prints the command for each tool instead of running it.

Setup installs the packages and builds the APK Builder. It checks for Java and downloads Java 17 if it's missing. Then it adds the APK Builder to your tool. Running it again is safe.

### Or ask your AI tool to set it up

Paste this into your AI tool:

> Set up the APK Builder MCP server for me. Clone https://github.com/Maher-W/apk_gemini.git into a folder that will stay (for example my home folder), then run `node local/setup.mjs --add <tool>` inside it, where `<tool>` is the one you are: claude, opencode, antigravity, gemini, or codex. Tell me when it's done and whether I need to restart you.

## Use it

1. **Restart your AI tool** so it loads the APK Builder.
2. Ask for an app, for example: *"Build me an Android app with a tip calculator and a dark theme."*

The AI writes the app, builds it, and fixes compile errors by itself. Then it tells you where the APK is saved: `Downloads/apk-builder/<App name>-<id>.apk`.

The first build downloads the Android SDK (about 1.5 GB) and takes 5–10 minutes. Later builds take about a minute.

### Install the APK on your phone

- **Copy the file to your phone** (USB cable, Google Drive, or send it to yourself), then open it. If Android asks, allow installing apps from that source.
- **Or over USB with debugging on:** ask the AI to run `adb install -r "<file>"`.

A new build of the same app installs over the old one, as long as you keep the data folder (see below).

## Where things are

| What | Where | Change with |
|---|---|---|
| Finished APKs | `Downloads/apk-builder` | `APK_OUTPUT_DIR` |
| Data: Android SDK, Gradle cache, database, and the key that signs your apps | Windows: `%LOCALAPPDATA%\ApkBuilder`<br>macOS: `~/Library/Application Support/ApkBuilder`<br>Linux: `~/.local/share/apk-builder` | `APK_BUILDER_HOME` |
| Log | `server.log` in the data folder | |

**Keep the data folder.** It holds the key that signs your apps. If you delete it, new builds can't install over apps already on your phone until you uninstall those apps first.

## How it works

Your AI tool starts `local/apk-builder-mcp.mjs`. This connector:
- starts the APK Builder on `127.0.0.1`, so only this computer can reach it;
- connects to it with a key and token it creates and keeps in the data folder;
- passes the AI's requests through.

If several sessions are open, they share one APK Builder. It stops when the session that started it closes, and starts again by itself when another session needs it. It's the same builder the server version uses, so apps are checked the same way: the AI can add only sources, resources, and assets, while the builder writes the Gradle files and the manifest.

## Update or remove

- **Update:** run `git pull` in the project folder, then `node local/setup.mjs` again.
- **Remove:** run your tool's remove command, for example `claude mcp remove --scope user apk-builder`. Then delete the project folder and the data folder.

## Troubleshooting

- **The tool says the server failed to connect.** Run `node local/setup.mjs` again, and look at `server.log` in the data folder.
- **Codex times out on its first start.** In `~/.codex/config.toml`, add `startup_timeout_sec = 30` under `[mcp_servers.apk-builder]`.
- **"Java was not found" in a build error.** Run `node local/setup.mjs --download-java`.
- **ARM64 Linux.** Google's `aapt2` build tool runs only on x86_64 Linux. Install the emulated `aapt2` from the "ARM64 servers only" step in [`deploy/self-host/README.md`](../deploy/self-host/README.md).
- **Test everything** with a real build: run `corepack pnpm install`, then `corepack pnpm --filter @workspace/scripts run local-test`.
