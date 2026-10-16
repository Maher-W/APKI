import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Request } from "express";
import { db, mcpSessionsTable } from "@workspace/db";

export function hashMcpToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function findSessionByToken(token: string) {
  const [session] = await db
    .select()
    .from(mcpSessionsTable)
    .where(eq(mcpSessionsTable.tokenHash, hashMcpToken(token)))
    .limit(1);
  return session ?? null;
}

export async function findSessionFromAuthorization(request: Request) {
  const authorization = request.get("authorization");
  const match = authorization?.match(/^Bearer ([A-Za-z0-9_-]{40,60})$/);
  if (!match) return null;
  return findSessionByToken(match[1]);
}
