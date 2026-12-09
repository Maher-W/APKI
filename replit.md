# Gemini APK Builder

Ask Gemini (or Claude/ChatGPT) for an Android app; a self-hosted server compiles it to an APK that the phone app downloads and installs.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (needs `PORT`; uses the embedded database unless `DATABASE_URL` is set)
- `node artifacts/api-server/dist/index.mjs --config <file.env>` — production start; values in the file override the environment
- `pnpm --filter @workspace/scripts run smoke -- --server <url> --key <SERVER_ACCESS_KEY> [--full]` — end-to-end check (OAuth, MCP, real APK build)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Try on a laptop: `deploy/windows/try-local.ps1` (temporary trycloudflare.com HTTPS address; `-LocalOnly` for none)
- Deploy: `deploy/windows/install.ps1` (Windows + Cloudflare Tunnel) or `deploy/self-host/README.md` (Linux)
- Phone APK: `deploy/phone/build-apk.ps1`
- AI tools on this computer (Claude Code, OpenCode, Antigravity, Gemini CLI, Codex): `node local/setup.mjs --add <tool>` (stdio connector `local/apk-builder-mcp.mjs`); test with `pnpm --filter @workspace/scripts run local-test`

## Stack

- pnpm workspaces (pnpm 11, pinned in package.json), Node.js 24, TypeScript 5.9
- API: Express 5, esbuild bundle
- DB: embedded PostgreSQL (PGlite) by default, or PostgreSQL via `DATABASE_URL`; Drizzle ORM
- Phone: Expo 57 / React Native 0.86
- Android builds: fixed Gradle template (AGP 9, Kotlin 2.3) + Google's Android CLI for SDK packages

## Where things live

- MCP protocol and tools: `artifacts/api-server/src/lib/mcp-protocol.ts`
- OAuth (RFC 9728/8414/7591, PKCE): `artifacts/api-server/src/routes/oauth.ts`
- Submission validation, manifest, build guide: `artifacts/api-server/src/lib/android-project.ts`
- Build worker: `artifacts/api-server/src/lib/native-android-builder.ts`; template: `artifacts/api-server/android-template/`
- DB schema: `lib/db/src/schema/`; idempotent table setup: `lib/db/src/bootstrap.ts` (keep in sync)
- API contract: `lib/api-spec/openapi.yaml`

## Architecture decisions

- AI apps sign in with OAuth + Dynamic Client Registration, because Gemini custom apps require it; the owner approves by typing a one-time pairing code from the phone. `/api/mcp/v1/:token` remains for clients without OAuth.
- The server owns the Gradle files and manifest; submissions may only add sources, resources, and assets, so untrusted code cannot change the build.
- Pairing a phone requires `SERVER_ACCESS_KEY`, so a public server cannot be used by strangers.
- Tables are created at startup (`prepareDatabase()`), so no migration step is needed on a new server.

## Product

- Phone app: set the server, connect, get pairing codes, see connected AI apps, track builds, install APKs.
- MCP tools: `get_android_build_guide`, `submit_android_project` (waits up to 55 s), `get_build_status`, `list_builds`.

## Gotchas

- React Native's Windows build fails if the project path contains spaces; `deploy/phone/build-apk.ps1` copies to `C:\gab-phone-build`.
- Every phone-app release must be signed with the key in `%USERPROFILE%\.gemini-apk-builder-signing`, or updates will not install.
- Keep `DATA_DIR/android-user-home` (debug signing key of generated apps) across server moves, or new builds of an app will not install over old ones.
