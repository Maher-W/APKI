# Threat Model

## Project Overview

Gemini APK Builder is an Expo phone app paired with an HTTPS MCP/API server. Gemini submits native Android Kotlin or Java source files; the server uses a fixed Android project template and Gradle to compile a debug APK. The phone downloads the APK and hands it to Android's installer, which still requires the user's confirmation.

## Assets

- **MCP connection tokens** — grant access to builds for one app installation. The database stores only SHA-256 token hashes; the raw token is returned once and stored by the phone in secure storage.
- **Generated source and APKs** — source is accepted temporarily for compilation; APK output is stored under the ignored `generated-artifacts/` directory and is accessible only through the matching session.
- **Database records** — session and build metadata, including status and compiler diagnostics.
- **Build host** — Android SDK, Java/Gradle processes, database connection, and Replit-provided environment secrets.

## Trust Boundaries

- **Gemini and phone to API** — MCP tool input and mobile requests are untrusted. HTTPS and per-installation random tokens protect access.
- **API to PostgreSQL** — parameterized Drizzle queries store hashes, build metadata, and temporary source files.
- **API to Android toolchain** — generated source is compiled as application code. It cannot provide Gradle scripts, wrapper files, or the manifest; the server supplies a fixed build project.
- **Build output to phone** — downloads require the owning session token. Android Package Installer performs the final installation only after the phone user approves it.

## Scan Anchors

- Production API entry: `artifacts/api-server/src/index.ts`; routes are mounted under `/api`.
- Highest-risk areas: `artifacts/api-server/src/routes/mcp.ts`, `artifacts/api-server/src/routes/builds.ts`, and `artifacts/api-server/src/lib/native-android-builder.ts`.
- Authenticated surfaces: `/api/mcp/session`, `/api/builds/*`, and the per-token `/api/mcp/v1/:token` MCP endpoint. `POST /api/mcp/sessions` is public and rate-limited.
- Mobile client: `artifacts/gemini-apk-builder`; mockup sandbox is development-only.

## Threat Categories

### Spoofing

An attacker who obtains a connection token can submit builds and access that installation's APKs. Tokens MUST be cryptographically random, stored only as hashes on the server, compared on every protected request, excluded from logs, and revocable by deleting the session. The phone MUST store its token in OS secure storage.

### Tampering and Elevation of Privilege

Gemini-generated source is untrusted and could try to escape the build directory or alter build behavior. File paths MUST be normalized and restricted to source, resource, and asset directories. The MCP tool MUST reject manifests, Gradle scripts, wrapper files, and unapproved file types. Commands MUST use fixed executable arguments rather than shell interpolation. Build/download queries MUST be scoped to the authenticated session to prevent cross-session access.

### Information Disclosure

MCP tokens MUST be redacted from application logs and MUST NOT be returned by session-status endpoints. API responses MUST omit source contents and database details. Temporary source files MUST be deleted after compilation. APK artifacts are local generated output; persistence across server replacement is not guaranteed until durable object storage is added.

### Denial of Service

Unauthenticated session creation, source submission, file count, source size, build frequency, build duration, and compiler output MUST be bounded. Builds MUST run sequentially with a timeout. The MCP HTTP body limit MUST remain finite.

### Repudiation

Build records MUST retain the owning session, creation/update timestamps, status, and bounded diagnostics so the owner can distinguish queued, successful, and failed builds. Tokens and source contents MUST not be written into logs.
