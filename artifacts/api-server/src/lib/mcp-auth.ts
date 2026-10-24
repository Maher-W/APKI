import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type { Request } from "express";
import { db, mcpSessionsTable, oauthTokensTable } from "@workspace/db";

export const ACCESS_TOKEN_PREFIX = "gab_at_";
export const REFRESH_TOKEN_PREFIX = "gab_rt_";

export function hashMcpToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export async function findSessionByToken(token: string) {
  const [session] = await db
    .select()
    .from(mcpSessionsTable)
    .where(eq(mcpSessionsTable.tokenHash, hashMcpToken(token)))
    .limit(1);
  return session ?? null;
}

export function bearerToken(request: Request) {
  const authorization = request.get("authorization");
  const match = authorization?.match(/^Bearer ([A-Za-z0-9._~+/-]{20,200}=*)$/i);
  return match?.[1] ?? null;
}

/** The phone app authenticates with its private session token. */
export async function findSessionFromAuthorization(request: Request) {
  const token = bearerToken(request);
  if (!token || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  return findSessionByToken(token);
}

/**
 * AI apps authenticate to /mcp with an OAuth access token. Clients that cannot
 * do OAuth (for example Gemini CLI) may send the phone session token instead.
 */
export async function findSessionForMcp(request: Request) {
  const token = bearerToken(request);
  if (!token) return { sessionId: null, tokenPresent: false } as const;

  if (token.startsWith(ACCESS_TOKEN_PREFIX)) {
    const [grant] = await db
      .update(oauthTokensTable)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(oauthTokensTable.accessTokenHash, hashMcpToken(token)),
          gt(oauthTokensTable.accessExpiresAt, new Date()),
        ),
      )
      .returning({ sessionId: oauthTokensTable.sessionId });
    return { sessionId: grant?.sessionId ?? null, tokenPresent: true } as const;
  }

  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    return { sessionId: null, tokenPresent: true } as const;
  }
  const session = await findSessionByToken(token);
  return { sessionId: session?.id ?? null, tokenPresent: true } as const;
}
