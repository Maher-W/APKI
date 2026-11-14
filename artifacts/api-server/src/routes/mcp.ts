import { randomInt } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, lt } from "drizzle-orm";
import {
  db,
  mcpSessionsTable,
  oauthClientsTable,
  oauthTokensTable,
  pairingCodesTable,
} from "@workspace/db";
import { CreateMcpSessionResponse } from "@workspace/api-zod";
import { FRAMEWORK_ID } from "../lib/android-project";
import { config, mcpUrl, publicBaseUrl, serverKeyMatches } from "../lib/config";
import { logger } from "../lib/logger";
import {
  bearerToken,
  findSessionByToken,
  findSessionForMcp,
  findSessionFromAuthorization,
  hashMcpToken,
  randomToken,
} from "../lib/mcp-auth";
import { handleMcpHttp } from "../lib/mcp-protocol";
import { createRateLimiter } from "../lib/rate-limit";
import { resourceMetadataUrl } from "./oauth";

// Phone-facing routes, mounted under /api.
export const phoneMcpRouter: IRouter = Router();
// The OAuth-protected MCP endpoint for AI apps, mounted at the server root.
export const rootMcpRouter: IRouter = Router();

const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const sessionLimiter = createRateLimiter({ limit: 5, windowMs: 60 * 60 * 1000 });
const pairingCodeLimiter = createRateLimiter({ limit: 20, windowMs: 60 * 60 * 1000 });
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function legacyEndpoint(request: Request, token: string) {
  return `${publicBaseUrl(request)}/api/mcp/v1/${token}`;
}

function sessionPayload(request: Request, session: typeof mcpSessionsTable.$inferSelect, token: string) {
  return {
    id: session.id,
    endpoint: legacyEndpoint(request, token),
    mcpUrl: mcpUrl(request),
    supportedFrameworks: [FRAMEWORK_ID],
    createdAt: session.createdAt.toISOString(),
  };
}

phoneMcpRouter.post("/mcp/sessions", async (request, response) => {
  if (!config.sessionCreationEnabled) {
    response.status(503).json({
      error: "This server has no SERVER_ACCESS_KEY configured, so new phone connections are disabled.",
    });
    return;
  }
  const body = (request.body ?? {}) as Record<string, unknown>;
  const providedKey = request.get("x-server-key") ?? body.serverKey;
  if (!serverKeyMatches(providedKey)) {
    // Lengths only, never the key: an extra or missing character shows up here.
    logger.warn(
      {
        enteredLength: typeof providedKey === "string" ? providedKey.trim().length : 0,
        expectedLength: config.serverAccessKey?.length ?? 0,
      },
      "Phone connection refused: the access key does not match SERVER_ACCESS_KEY (did you redeploy after changing it?)",
    );
    response.status(403).json({ error: "The server access key is missing or wrong." });
    return;
  }
  if (!sessionLimiter(request.ip || "unknown")) {
    response.status(429).json({ error: "Too many connection requests. Try again later." });
    return;
  }

  const token = randomToken(32);
  try {
    const [session] = await db
      .insert(mcpSessionsTable)
      .values({ tokenHash: hashMcpToken(token) })
      .returning();
    const payload = CreateMcpSessionResponse.parse({ ...sessionPayload(request, session, token), token });
    response.status(201).json(payload);
  } catch (error) {
    logger.error({ err: error }, "Could not create phone session");
    response.status(500).json({ error: "Could not create the connection." });
  }
});

phoneMcpRouter.get("/mcp/session", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  response.json(sessionPayload(request, session, bearerToken(request)!));
});

phoneMcpRouter.delete("/mcp/session", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  await db.delete(mcpSessionsTable).where(eq(mcpSessionsTable.id, session.id));
  response.status(204).end();
});

phoneMcpRouter.post("/mcp/pairing-code", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  if (!pairingCodeLimiter(session.id)) {
    response.status(429).json({ error: "Too many pairing codes. Try again later." });
    return;
  }
  let code = "";
  for (let index = 0; index < 8; index += 1) code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);
  // Only the newest code for a phone is valid.
  await db.delete(pairingCodesTable).where(eq(pairingCodesTable.sessionId, session.id));
  await db.delete(pairingCodesTable).where(lt(pairingCodesTable.expiresAt, new Date()));
  await db.insert(pairingCodesTable).values({ codeHash: hashMcpToken(code), sessionId: session.id, expiresAt });
  response.status(201).json({
    code: `${code.slice(0, 4)}-${code.slice(4)}`,
    expiresAt: expiresAt.toISOString(),
    mcpUrl: mcpUrl(request),
  });
});

phoneMcpRouter.get("/mcp/connections", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const grants = await db
    .select({
      id: oauthTokensTable.id,
      clientName: oauthClientsTable.name,
      createdAt: oauthTokensTable.createdAt,
      lastUsedAt: oauthTokensTable.lastUsedAt,
    })
    .from(oauthTokensTable)
    .innerJoin(oauthClientsTable, eq(oauthTokensTable.clientId, oauthClientsTable.id))
    .where(eq(oauthTokensTable.sessionId, session.id))
    .orderBy(desc(oauthTokensTable.lastUsedAt));
  response.json(
    grants.map((grant) => ({
      id: grant.id,
      clientName: grant.clientName,
      createdAt: grant.createdAt.toISOString(),
      lastUsedAt: grant.lastUsedAt.toISOString(),
    })),
  );
});

phoneMcpRouter.delete("/mcp/connections/:connectionId", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const connectionId = request.params.connectionId;
  if (!UUID_PATTERN.test(connectionId)) {
    response.status(404).json({ error: "Connection not found." });
    return;
  }
  const deleted = await db
    .delete(oauthTokensTable)
    .where(and(eq(oauthTokensTable.id, connectionId), eq(oauthTokensTable.sessionId, session.id)))
    .returning({ id: oauthTokensTable.id });
  if (deleted.length === 0) {
    response.status(404).json({ error: "Connection not found." });
    return;
  }
  response.status(204).end();
});

function methodNotAllowed(_request: Request, response: Response) {
  response.set("Allow", "POST").status(405).json({ error: "Use POST for MCP requests." });
}

// Token-in-URL endpoint for MCP clients that cannot sign in with OAuth.
phoneMcpRouter.post("/mcp/v1/:token", async (request, response) => {
  const token = request.params.token;
  const session = /^[A-Za-z0-9_-]{40,60}$/.test(token) ? await findSessionByToken(token) : null;
  if (!session) {
    response.status(401).json({ error: "Invalid MCP connection token." });
    return;
  }
  await db.update(mcpSessionsTable).set({ lastSeenAt: new Date() }).where(eq(mcpSessionsTable.id, session.id));
  await handleMcpHttp(request, response, session.id);
});
phoneMcpRouter.all("/mcp/v1/:token", methodNotAllowed);

rootMcpRouter.post("/mcp", async (request, response) => {
  const { sessionId, tokenPresent } = await findSessionForMcp(request);
  if (!sessionId) {
    response
      .status(401)
      .set(
        "WWW-Authenticate",
        `Bearer resource_metadata="${resourceMetadataUrl(request)}", scope="mcp"${tokenPresent ? ', error="invalid_token"' : ""}`,
      )
      .json({
        error: tokenPresent ? "invalid_token" : "unauthorized",
        error_description: "Sign in through OAuth to use this MCP server.",
      });
    return;
  }
  await db.update(mcpSessionsTable).set({ lastSeenAt: new Date() }).where(eq(mcpSessionsTable.id, sessionId));
  await handleMcpHttp(request, response, sessionId);
});
rootMcpRouter.all("/mcp", methodNotAllowed);
