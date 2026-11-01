import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, count, eq, gt } from "drizzle-orm";
import {
  db,
  oauthAuthCodesTable,
  oauthClientsTable,
  oauthTokensTable,
  pairingCodesTable,
} from "@workspace/db";
import { config, publicBaseUrl } from "../lib/config";
import { logger } from "../lib/logger";
import {
  ACCESS_TOKEN_PREFIX,
  hashMcpToken,
  randomToken,
  REFRESH_TOKEN_PREFIX,
} from "../lib/mcp-auth";
import { createRateLimiter } from "../lib/rate-limit";

const router: IRouter = Router();

export const OAUTH_SCOPE = "mcp";
const ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const MAX_CLIENTS = 500;
const AUTH_METHODS = ["none", "client_secret_basic", "client_secret_post"];

const registrationLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 60 * 1000 });
const pairingAttemptLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
const globalPairingAttemptLimiter = createRateLimiter({ limit: 60, windowMs: 15 * 60 * 1000 });

export function resourceMetadataUrl(request: Request) {
  return `${publicBaseUrl(request)}/.well-known/oauth-protected-resource/mcp`;
}

function protectedResourceMetadata(request: Request) {
  const base = publicBaseUrl(request);
  return {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    scopes_supported: [OAUTH_SCOPE],
    resource_name: "Gemini APK Builder",
  };
}

function authorizationServerMetadata(request: Request) {
  const base = publicBaseUrl(request);
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: AUTH_METHODS,
    revocation_endpoint_auth_methods_supported: AUTH_METHODS,
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [OAUTH_SCOPE],
    authorization_response_iss_parameter_supported: true,
  };
}

router.get(
  ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"],
  (request, response) => {
    response.set("Cache-Control", "no-cache").json(protectedResourceMetadata(request));
  },
);

router.get(
  ["/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/mcp"],
  (request, response) => {
    response.set("Cache-Control", "no-cache").json(authorizationServerMetadata(request));
  },
);

function redirectUriAllowed(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "http:") {
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  }
  if (url.protocol !== "https:") {
    return config.oauthAllowAnyRedirect && /^[a-z][a-z0-9+.-]*:$/.test(url.protocol);
  }
  if (config.oauthAllowAnyRedirect) return true;
  const host = url.hostname.toLowerCase();
  return config.oauthRedirectHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function oauthError(response: Response, status: number, error: string, description: string) {
  response.status(status).set("Cache-Control", "no-store").json({ error, error_description: description });
}

router.post("/oauth/register", async (request, response) => {
  if (!registrationLimiter(request.ip || "unknown")) {
    oauthError(response, 429, "too_many_requests", "Too many registrations. Try again later.");
    return;
  }
  const body = (request.body ?? {}) as Record<string, unknown>;
  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length < 1 || redirectUris.length > 10) {
    oauthError(response, 400, "invalid_redirect_uri", "Provide between 1 and 10 redirect_uris.");
    return;
  }
  const rejected = redirectUris.filter((uri) => !redirectUriAllowed(uri));
  if (rejected.length > 0) {
    logger.warn(
      { redirectUris: rejected.map((uri) => String(uri).slice(0, 200)) },
      "OAuth registration rejected a redirect URI; add its host to OAUTH_REDIRECT_HOSTS if this app is trusted",
    );
    oauthError(response, 400, "invalid_redirect_uri", "This redirect URI is not allowed by the server.");
    return;
  }

  const method = typeof body.token_endpoint_auth_method === "string" ? body.token_endpoint_auth_method : "client_secret_basic";
  if (!AUTH_METHODS.includes(method)) {
    oauthError(response, 400, "invalid_client_metadata", "Unsupported token_endpoint_auth_method.");
    return;
  }
  if (Array.isArray(body.grant_types) && !body.grant_types.includes("authorization_code")) {
    oauthError(response, 400, "invalid_client_metadata", "grant_types must include authorization_code.");
    return;
  }
  if (Array.isArray(body.response_types) && !body.response_types.includes("code")) {
    oauthError(response, 400, "invalid_client_metadata", "response_types must include code.");
    return;
  }

  const [clients] = await db.select({ value: count() }).from(oauthClientsTable);
  if ((clients?.value ?? 0) >= MAX_CLIENTS) {
    oauthError(response, 400, "invalid_client_metadata", "Too many registered apps on this server.");
    return;
  }

  const clientName =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 80)
      : "AI assistant";
  const clientId = `gab_client_${randomToken(18)}`;
  const clientSecret = method === "none" ? null : randomToken(32);
  await db.insert(oauthClientsTable).values({
    id: clientId,
    secretHash: clientSecret ? hashMcpToken(clientSecret) : null,
    name: clientName,
    redirectUris: redirectUris as string[],
    tokenEndpointAuthMethod: method,
  });
  logger.info({ clientName }, "OAuth client registered");

  response.status(201).set("Cache-Control", "no-store").json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: method,
    scope: OAUTH_SCOPE,
  });
});

type AuthorizeRequest = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope: string;
  resource: string;
};

function stringParam(source: Record<string, unknown>, key: string) {
  const value = source[key];
  return typeof value === "string" ? value : "";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sendPage(response: Response, status: number, title: string, body: string) {
  response
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
    })
    .send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f6fb; --card:#fff; --text:#17171c; --muted:#5f6070; --accent:#3b5bdb; --line:#dfe0ea; --bad:#c92a2a; }
  @media (prefers-color-scheme: dark) { :root { --bg:#111216; --card:#1b1c22; --text:#f1f1f5; --muted:#a3a4b3; --accent:#8ea2ff; --line:#2d2e38; --bad:#ff8787; } }
  body { margin:0; background:var(--bg); color:var(--text); font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:440px; margin:0 auto; padding:40px 16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:24px; }
  h1 { font-size:22px; margin:0 0 8px; }
  p { margin:0 0 14px; color:var(--muted); }
  label { display:block; font-weight:600; margin:18px 0 8px; }
  input[type=text] { box-sizing:border-box; width:100%; font:600 24px/1.2 ui-monospace, monospace; letter-spacing:4px; text-transform:uppercase; padding:12px 14px; border-radius:12px; border:1px solid var(--line); background:var(--bg); color:var(--text); }
  .row { display:flex; gap:10px; margin-top:18px; }
  button { flex:1; font:600 15px system-ui, sans-serif; padding:13px; border-radius:12px; border:1px solid var(--line); background:transparent; color:var(--text); cursor:pointer; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
  .error { color:var(--bad); font-weight:600; }
  .rtl { direction:rtl; text-align:right; }
  code { font-size:14px; }
</style>
</head>
<body><main><div class="card">${body}</div></main></body>
</html>`);
}

function renderConsent(response: Response, request: AuthorizeRequest, error?: string) {
  const hidden = (
    [
      ["client_id", request.clientId],
      ["redirect_uri", request.redirectUri],
      ["state", request.state],
      ["code_challenge", request.codeChallenge],
      ["scope", request.scope],
      ["resource", request.resource],
    ] as const
  )
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join("\n");
  const redirectHost = (() => {
    try {
      return new URL(request.redirectUri).host;
    } catch {
      return request.redirectUri;
    }
  })();
  sendPage(
    response,
    error ? 400 : 200,
    "Connect to APK Builder",
    `<h1>Connect ${escapeHtml(request.clientName)}</h1>
<p><strong>${escapeHtml(request.clientName)}</strong> (returning to <code>${escapeHtml(redirectHost)}</code>) wants to build Android apps on your APK Builder server.</p>
<p>Open the <strong>Gemini APK Builder</strong> app on your phone, go to <strong>Gemini MCP</strong>, and tap <strong>Get pairing code</strong>.</p>
<p class="rtl">افتح تطبيق Gemini APK Builder على هاتفك، ثم Gemini MCP، واضغط Get pairing code وأدخل الرمز هنا.</p>
${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
<form method="post" action="/oauth/authorize">
${hidden}
<label for="pairing_code">Pairing code</label>
<input id="pairing_code" name="pairing_code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="XXXX-XXXX" required autofocus>
<div class="row">
<button type="submit" name="action" value="deny" formnovalidate>Cancel</button>
<button type="submit" name="action" value="approve" class="primary">Connect</button>
</div>
</form>`,
  );
}

function renderInvalidRequest(response: Response, message: string) {
  sendPage(
    response,
    400,
    "Connection request not valid",
    `<h1>This connection link is not valid</h1><p>${escapeHtml(message)}</p><p>Go back to the AI app and add the server again.</p>`,
  );
}

function redirectWithParams(response: Response, request: Request, redirectUri: string, params: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  url.searchParams.set("iss", publicBaseUrl(request));
  response.set("Cache-Control", "no-store").redirect(302, url.toString());
}

/** Validates the client and redirect URI; returns null after rendering an error page. */
async function parseAuthorizeRequest(
  request: Request,
  response: Response,
  source: Record<string, unknown>,
): Promise<AuthorizeRequest | null> {
  const clientId = stringParam(source, "client_id");
  const [client] = clientId
    ? await db.select().from(oauthClientsTable).where(eq(oauthClientsTable.id, clientId)).limit(1)
    : [];
  if (!client) {
    renderInvalidRequest(response, "The app that sent you here is not registered with this server.");
    return null;
  }
  const requestedRedirect = stringParam(source, "redirect_uri");
  const redirectUri = requestedRedirect || (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    renderInvalidRequest(response, "The return address does not match the registered app.");
    return null;
  }

  // Send state back exactly as received. AI apps such as Gemini put an encrypted,
  // signed value here, so changing a single character breaks their sign-in.
  const state = stringParam(source, "state");
  if (state.length > 16_384) {
    renderInvalidRequest(response, "The connection request is too large.");
    return null;
  }
  const responseType = stringParam(source, "response_type") || "code";
  if (responseType !== "code") {
    redirectWithParams(response, request, redirectUri, { error: "unsupported_response_type", state });
    return null;
  }
  const codeChallenge = stringParam(source, "code_challenge");
  const method = stringParam(source, "code_challenge_method") || "S256";
  if (method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    redirectWithParams(response, request, redirectUri, {
      error: "invalid_request",
      error_description: "PKCE with code_challenge_method S256 is required.",
      state,
    });
    return null;
  }
  const resource = stringParam(source, "resource");
  if (resource) {
    let resourceOrigin = "";
    try {
      resourceOrigin = new URL(resource).origin;
    } catch {
      // handled below
    }
    if (resourceOrigin !== publicBaseUrl(request)) {
      redirectWithParams(response, request, redirectUri, {
        error: "invalid_target",
        error_description: "Unknown resource.",
        state,
      });
      return null;
    }
  }

  return {
    clientId: client.id,
    clientName: client.name,
    redirectUri,
    state,
    codeChallenge,
    scope: OAUTH_SCOPE,
    resource,
  };
}

export function normalizePairingCode(value: unknown) {
  return typeof value === "string" ? value.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
}

router.get("/oauth/authorize", async (request, response) => {
  const parsed = await parseAuthorizeRequest(request, response, request.query as Record<string, unknown>);
  if (!parsed) return;
  logger.info({ clientName: parsed.clientName, stateLength: parsed.state.length }, "Pairing page opened");
  renderConsent(response, parsed);
});

router.post("/oauth/authorize", async (request, response) => {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const parsed = await parseAuthorizeRequest(request, response, body);
  if (!parsed) return;

  if (stringParam(body, "action") === "deny") {
    redirectWithParams(response, request, parsed.redirectUri, { error: "access_denied", state: parsed.state });
    return;
  }
  if (!pairingAttemptLimiter(request.ip || "unknown") || !globalPairingAttemptLimiter("all")) {
    renderConsent(response, parsed, "Too many attempts. Wait 15 minutes and try again.");
    return;
  }

  const code = normalizePairingCode(body.pairing_code);
  const [pairing] =
    code.length === 8
      ? await db
          .delete(pairingCodesTable)
          .where(and(eq(pairingCodesTable.codeHash, hashMcpToken(code)), gt(pairingCodesTable.expiresAt, new Date())))
          .returning({ sessionId: pairingCodesTable.sessionId })
      : [];
  if (!pairing) {
    renderConsent(response, parsed, "That code is wrong or has expired. Get a new code in the phone app.");
    return;
  }

  const authorizationCode = randomToken(32);
  await db.insert(oauthAuthCodesTable).values({
    codeHash: hashMcpToken(authorizationCode),
    clientId: parsed.clientId,
    sessionId: pairing.sessionId,
    redirectUri: parsed.redirectUri,
    codeChallenge: parsed.codeChallenge,
    scope: parsed.scope,
    expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
  });
  logger.info({ clientName: parsed.clientName }, "AI app connected with a pairing code");
  redirectWithParams(response, request, parsed.redirectUri, { code: authorizationCode, state: parsed.state });
});

function hashesMatch(candidate: string, expectedHash: string) {
  const left = Buffer.from(hashMcpToken(candidate), "hex");
  const right = Buffer.from(expectedHash, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

async function authenticateClient(request: Request, body: Record<string, unknown>) {
  let clientId = stringParam(body, "client_id");
  let clientSecret = stringParam(body, "client_secret");
  const basic = request.get("authorization")?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if (basic) {
    const decoded = Buffer.from(basic[1], "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator > 0) {
      try {
        clientId = decodeURIComponent(decoded.slice(0, separator).replace(/\+/g, " "));
        clientSecret = decodeURIComponent(decoded.slice(separator + 1).replace(/\+/g, " "));
      } catch {
        return null;
      }
    }
  }
  if (!clientId) return null;
  const [client] = await db.select().from(oauthClientsTable).where(eq(oauthClientsTable.id, clientId)).limit(1);
  if (!client) return null;
  if (client.secretHash && !(clientSecret && hashesMatch(clientSecret, client.secretHash))) return null;
  return client;
}

function issueTokenResponse(response: Response, accessToken: string, refreshToken: string) {
  response.set({ "Cache-Control": "no-store", Pragma: "no-cache" }).json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: OAUTH_SCOPE,
  });
}

router.post("/oauth/token", async (request, response) => {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const client = await authenticateClient(request, body);
  if (!client) {
    response.set("WWW-Authenticate", 'Basic realm="gemini-apk-builder"');
    oauthError(response, 401, "invalid_client", "Client authentication failed.");
    return;
  }

  const grantType = stringParam(body, "grant_type");
  if (grantType === "authorization_code") {
    const code = stringParam(body, "code");
    const verifier = stringParam(body, "code_verifier");
    if (!code || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
      oauthError(response, 400, "invalid_request", "code and a valid code_verifier are required.");
      return;
    }
    // Deleting first makes each authorization code single-use.
    const [grant] = await db
      .delete(oauthAuthCodesTable)
      .where(eq(oauthAuthCodesTable.codeHash, hashMcpToken(code)))
      .returning();
    const redirectUri = stringParam(body, "redirect_uri");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    if (
      !grant ||
      grant.clientId !== client.id ||
      grant.expiresAt.getTime() < Date.now() ||
      (redirectUri && redirectUri !== grant.redirectUri) ||
      challenge !== grant.codeChallenge
    ) {
      oauthError(response, 400, "invalid_grant", "The authorization code is invalid, expired, or already used.");
      return;
    }

    const accessToken = `${ACCESS_TOKEN_PREFIX}${randomToken(32)}`;
    const refreshToken = `${REFRESH_TOKEN_PREFIX}${randomToken(32)}`;
    await db.insert(oauthTokensTable).values({
      clientId: client.id,
      sessionId: grant.sessionId,
      accessTokenHash: hashMcpToken(accessToken),
      accessExpiresAt: new Date(Date.now() + ACCESS_TOKEN_TTL_MS),
      refreshTokenHash: hashMcpToken(refreshToken),
      refreshExpiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      scope: grant.scope,
    });
    issueTokenResponse(response, accessToken, refreshToken);
    return;
  }

  if (grantType === "refresh_token") {
    const refreshToken = stringParam(body, "refresh_token");
    if (!refreshToken.startsWith(REFRESH_TOKEN_PREFIX)) {
      oauthError(response, 400, "invalid_grant", "Unknown refresh token.");
      return;
    }
    const accessToken = `${ACCESS_TOKEN_PREFIX}${randomToken(32)}`;
    const [updated] = await db
      .update(oauthTokensTable)
      .set({
        accessTokenHash: hashMcpToken(accessToken),
        accessExpiresAt: new Date(Date.now() + ACCESS_TOKEN_TTL_MS),
        refreshExpiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        lastUsedAt: new Date(),
      })
      .where(
        and(
          eq(oauthTokensTable.refreshTokenHash, hashMcpToken(refreshToken)),
          eq(oauthTokensTable.clientId, client.id),
          gt(oauthTokensTable.refreshExpiresAt, new Date()),
        ),
      )
      .returning({ id: oauthTokensTable.id });
    if (!updated) {
      oauthError(response, 400, "invalid_grant", "The refresh token is invalid, expired, or revoked.");
      return;
    }
    issueTokenResponse(response, accessToken, refreshToken);
    return;
  }

  oauthError(response, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
});

router.post("/oauth/revoke", async (request, response) => {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const client = await authenticateClient(request, body);
  const token = stringParam(body, "token");
  if (client && token) {
    const column = token.startsWith(REFRESH_TOKEN_PREFIX)
      ? oauthTokensTable.refreshTokenHash
      : oauthTokensTable.accessTokenHash;
    await db
      .delete(oauthTokensTable)
      .where(and(eq(column, hashMcpToken(token)), eq(oauthTokensTable.clientId, client.id)));
  }
  response.status(200).set("Cache-Control", "no-store").end();
});

export default router;
