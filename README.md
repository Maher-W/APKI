# Gemini APK Builder

Ask Gemini for an Android app on your phone. Your own server compiles it, and you install the APK
in one tap.

```
Gemini ──(MCP + OAuth)──▶ your server (gemini.example.com) ──▶ APK
                                                        │
Phone app ◀──────────── download, then Android's installer
```

| Part | Folder |
|---|---|
| Server: MCP endpoint, OAuth sign-in, Android build worker | `artifacts/api-server` |
| Phone app (Expo / React Native) | `artifacts/gemini-apk-builder` |
| Shared database schema and API contract | `lib/db`, `lib/api-spec` |
| End-to-end test (`pnpm --filter @workspace/scripts run smoke`) | `scripts/src/smoke-test.ts` |

## Set it up

0. **Just trying it?** Run `deploy\windows\try-local.ps1` on your laptop. It starts the server with a temporary HTTPS address, so you don't need a VPS or a domain.
1. **Server.** On a server running Coolify (Ubuntu), see [`deploy/coolify/README.md`](deploy/coolify/README.md): no commands needed. On Windows, see [`deploy/windows/README.md`](deploy/windows/README.md): one command, with Cloudflare Tunnel for HTTPS. On Linux, see [`deploy/self-host/README.md`](deploy/self-host/README.md).
2. **Phone app.** Install the APK, built with [`deploy/phone/build-apk.ps1`](deploy/phone/build-apk.ps1). Enter the server address and access key, then tap **Connect this phone**.
3. **Gemini.** On gemini.google.com go to **Settings → Connected apps → Add a custom app**, paste `https://<your domain>/mcp`, and enter the pairing code shown in the phone app.

Gemini can build native Android apps in Kotlin (Jetpack Compose) or Java. Flutter, React Native, and iOS
projects are not supported. The MCP tool `get_android_build_guide` lists the exact libraries and rules.

## Security in short

- Pairing a phone requires the server's access key. An AI app gets access only after you type a one-time pairing code into its sign-in page.
- Submitted code can add only sources, resources, and assets. The server writes the Gradle files and the manifest, and permissions come from an allowlist.
- Phones can disconnect any AI app or revoke everything. Android still asks before installing any APK.

Details: [`threat_model.md`](threat_model.md).
