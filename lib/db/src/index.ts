import { mkdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { ensureDatabaseSchema } from "./bootstrap";
import * as schema from "./schema";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Directory for everything the server writes: the embedded database, APKs,
 * build folders, and Android/Gradle caches. The default assumes the server
 * runs from artifacts/api-server, as `pnpm --filter` does.
 */
export function resolveDataDir() {
  const configured = process.env.DATA_DIR?.trim();
  return configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), "../../generated-artifacts");
}

function createDatabase() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    return {
      db: drizzleNodePg(pool, { schema }) as Database,
      description: "PostgreSQL (DATABASE_URL)",
      close: () => pool.end(),
    };
  }

  // Without DATABASE_URL, use an embedded PostgreSQL (PGlite) stored on disk,
  // so a self-hosted server needs no separate database install.
  const dataDir = path.join(resolveDataDir(), "database");
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  return {
    db: drizzlePglite(client, { schema }) as Database,
    description: `embedded PostgreSQL at ${dataDir}`,
    close: () => client.close(),
  };
}

const database = createDatabase();

export const db = database.db;
export const databaseDescription = database.description;
export const closeDatabase = database.close;

export function prepareDatabase() {
  return ensureDatabaseSchema(db);
}

export * from "./schema";
