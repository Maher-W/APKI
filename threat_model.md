# Threat Model

## Project Overview

Gemini APK Builder is an Expo phone app paired with a self-hosted HTTPS MCP/API server. An AI app (Gemini, Claude, ChatGPT) connects to the server's `/mcp` endpoint through OAuth and submits native Android Kotlin or Java source files. The server compiles them into a debug APK using a fixed Android project template and Gradle. The phone downloads the APK and hands it to Android's installer, which still requires the user's confirmation.

## Assets

- **Server access key** (`SERVER_ACCESS_KEY`): required to pair a phone with the server. Stored only in the server config and the phone's secure storage.
- **Phone session tokens**: grant access to one phone's builds. The database stores only SHA-256 hashes; the raw token is returned once and kept in the phone's secure storage.
- **OAuth credentials**: client secrets, authorization codes, access tokens (24 h), and refresh tokens (180 days, sliding). Stored only as SHA-256 hashes and bound to one phone session.
- **Pairing codes**: one-time, 8-character, 10-minute codes the phone shows and the owner types into the OAuth approval page.
- **Generated source and APKs**: source is kept only until the build finishes. APKs are stored under `DATA_DIR/apks`, can be downloaded only by the owning phone, and are deleted after `APK_RETENTION_DAYS`.
- **Build host**: Java, Gradle, and the Android SDK; the database; the debug signing key in `DATA_DIR/android-user-home`.

## Trust Boundaries

- **AI app to `/mcp`**: requests carry OAuth bearer tokens issued after the owner approves with a pairing code. Without a valid token, `/mcp` returns 401 with RFC 9728 resource metadata.
- **Phone to `/api`**: the access key creates a session; later requests carry the session bearer token.
- **API to database**: parameterized Drizzle queries over embedded PGlite or PostgreSQL.
- **API to Android toolchain**: generated source is compiled as application code but cannot change the build. The server writes the Gradle files and the manifest, and Gradle runs with an allowlisted environment that excludes server secrets.
- **Build output to phone**: downloads require the owning session token, and Android Package Installer asks the user before installing.
- **Local connector (`local/apk-builder-mcp.mjs`)**: an AI tool on the same computer starts it over stdio. It runs the server on `127.0.0.1` only, with a random access key and a session token kept in the user's data folder (`APK_BUILDER_HOME`), and forwards MCP messages to the token endpoint. A lock file makes sure only one server opens the database. In this mode (`APK_OUTPUT_DIR` set), finished APKs are copied to the output folder and the tools return the file path.

## Scan Anchors

- Entry point: `artifacts/api-server/src/index.ts` (with `load-env.ts` for the config file). Routes: `/api/*` (phone), `/mcp`, `/oauth/*`, `/.well-known/*`.
- Highest-risk code: `src/routes/oauth.ts`, `src/routes/mcp.ts`, `src/lib/mcp-protocol.ts`, `src/lib/android-project.ts` (input validation and manifest), and `src/lib/native-android-builder.ts`.
- Public endpoints: health/server-info, OAuth metadata, `POST /oauth/register` (rate-limited, redirect hosts allowlisted), and `GET/POST /oauth/authorize` (pairing-code attempts rate-limited per IP and globally).
- Mobile client: `artifacts/gemini-apk-builder`. The mockup sandbox is development-only.
- Local connector and setup: `local/apk-builder-mcp.mjs`, `local/setup.mjs` (downloads Java 17 from Adoptium and checks its SHA-256).

## Threat Categories

### Spoofing

Only someone with the server access key can pair a phone. In production, new phone sessions are refused until `SERVER_ACCESS_KEY` is set. An AI app gets tokens only after the owner enters a valid, unexpired, single-use pairing code. Authorization codes require PKCE S256, are single-use, expire in 5 minutes, and are bound to the client and redirect URI. DCR accepts only redirect URIs on allowlisted hosts (Google, Anthropic, OpenAI, and loopback) plus any hosts in `OAUTH_REDIRECT_HOSTS`. The approval page shows the client name and redirect host and cannot be framed.

### Tampering and Elevation of Privilege

Submitted paths are normalized and limited to the app's Kotlin/Java package, Android resource directories, and assets. Traversal, absolute paths, backslashes, colons, and Windows device names are rejected. The tool rejects manifests, Gradle files, wrapper files, and the builder's theme file. Permissions come from an allowlist and are written into a builder-generated manifest, so submitted code cannot declare services or receivers. Commands use fixed arguments without a shell. Every build and download query is scoped to the authenticated session. On Windows, the background tasks run as LocalService with write access only to the data and log folders.

Icon image links (`icon.imageUrl`) are fetched by the server, so they could be used to reach internal services (SSRF). `src/lib/safe-download.ts` allows only http(s) links to public internet addresses. It checks every DNS answer at connection time and IP-literal hosts before connecting, including IPv4-mapped and IPv4-compatible IPv6 forms, on every redirect (at most three). Downloads are limited to 5 MB and 20 seconds, and only PNG, JPEG, and GIF content (detected from the bytes) is accepted.

### Information Disclosure

Tokens never appear in logs: request logs record only the path, and the token in the URL of the token-URL MCP endpoint is redacted. Responses contain no source contents. Compiler errors returned to the AI have server paths removed. The token-URL MCP endpoint, shown to the phone owner under Advanced, is equivalent to the session token and is documented as secret. On Windows the config folder is readable only by administrators, SYSTEM, and the service account.

### Denial of Service

Phone session creation (5/hour/IP), DCR (30/hour/IP), and pairing attempts (10 per 15 minutes per IP, 60 globally) are rate-limited in memory with pruning. Builds run one at a time with a timeout (default 15 minutes). Each phone may have one active build and `BUILDS_PER_DAY` builds per day. The global queue is capped by `MAX_QUEUED_BUILDS`. Submissions are limited to 80 files and 3 MB, and HTTP bodies to 8 MB. Registered OAuth clients are capped at 500.

### Repudiation

Build records keep the owning session, timestamps, status, and bounded diagnostics. OAuth grants record their client name, creation time, and last use. The phone lists connected AI apps and can revoke each one, or revoke its whole session, which deletes the session's grants and builds.
