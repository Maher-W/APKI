import { sql } from "drizzle-orm";
import type { Database } from "./index";

// Idempotent schema setup so a fresh server needs no separate migration step.
// Keep in sync with ./schema; names match what drizzle-kit generates, so
// `pnpm --filter @workspace/db run push` stays a no-op on a bootstrapped database.
const statements = [
  `CREATE TABLE IF NOT EXISTS "apk_mcp_sessions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "token_hash" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "apk_mcp_sessions_token_hash_unique" UNIQUE("token_hash")
  )`,
  `CREATE TABLE IF NOT EXISTS "apk_builds" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "session_id" uuid NOT NULL,
    "name" text NOT NULL,
    "application_id" text NOT NULL,
    "framework" text NOT NULL,
    "status" text DEFAULT 'queued' NOT NULL,
    "progress" text DEFAULT 'Queued' NOT NULL,
    "error_message" text,
    "file_count" integer NOT NULL,
    "source_files" jsonb NOT NULL,
    "apk_path" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "apk_builds_session_id_apk_mcp_sessions_id_fk" FOREIGN KEY ("session_id")
      REFERENCES "public"."apk_mcp_sessions"("id") ON DELETE cascade ON UPDATE no action
  )`,
  `ALTER TABLE "apk_builds" ADD COLUMN IF NOT EXISTS "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL`,
  `ALTER TABLE "apk_builds" ADD COLUMN IF NOT EXISTS "icon" jsonb`,
  `CREATE INDEX IF NOT EXISTS "apk_builds_session_created_idx" ON "apk_builds" USING btree ("session_id","created_at")`,
  `CREATE INDEX IF NOT EXISTS "apk_builds_status_created_idx" ON "apk_builds" USING btree ("status","created_at")`,
  `CREATE TABLE IF NOT EXISTS "apk_oauth_clients" (
    "id" text PRIMARY KEY NOT NULL,
    "secret_hash" text,
    "name" text NOT NULL,
    "redirect_uris" jsonb NOT NULL,
    "token_endpoint_auth_method" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "apk_oauth_codes" (
    "code_hash" text PRIMARY KEY NOT NULL,
    "client_id" text NOT NULL,
    "session_id" uuid NOT NULL,
    "redirect_uri" text NOT NULL,
    "code_challenge" text NOT NULL,
    "scope" text NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "apk_oauth_codes_client_id_apk_oauth_clients_id_fk" FOREIGN KEY ("client_id")
      REFERENCES "public"."apk_oauth_clients"("id") ON DELETE cascade ON UPDATE no action,
    CONSTRAINT "apk_oauth_codes_session_id_apk_mcp_sessions_id_fk" FOREIGN KEY ("session_id")
      REFERENCES "public"."apk_mcp_sessions"("id") ON DELETE cascade ON UPDATE no action
  )`,
  `CREATE TABLE IF NOT EXISTS "apk_oauth_tokens" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "client_id" text NOT NULL,
    "session_id" uuid NOT NULL,
    "access_token_hash" text NOT NULL,
    "access_expires_at" timestamp with time zone NOT NULL,
    "refresh_token_hash" text NOT NULL,
    "refresh_expires_at" timestamp with time zone NOT NULL,
    "scope" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "apk_oauth_tokens_access_token_hash_unique" UNIQUE("access_token_hash"),
    CONSTRAINT "apk_oauth_tokens_refresh_token_hash_unique" UNIQUE("refresh_token_hash"),
    CONSTRAINT "apk_oauth_tokens_client_id_apk_oauth_clients_id_fk" FOREIGN KEY ("client_id")
      REFERENCES "public"."apk_oauth_clients"("id") ON DELETE cascade ON UPDATE no action,
    CONSTRAINT "apk_oauth_tokens_session_id_apk_mcp_sessions_id_fk" FOREIGN KEY ("session_id")
      REFERENCES "public"."apk_mcp_sessions"("id") ON DELETE cascade ON UPDATE no action
  )`,
  `CREATE INDEX IF NOT EXISTS "apk_oauth_tokens_session_idx" ON "apk_oauth_tokens" USING btree ("session_id")`,
  `CREATE TABLE IF NOT EXISTS "apk_pairing_codes" (
    "code_hash" text PRIMARY KEY NOT NULL,
    "session_id" uuid NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "apk_pairing_codes_session_id_apk_mcp_sessions_id_fk" FOREIGN KEY ("session_id")
      REFERENCES "public"."apk_mcp_sessions"("id") ON DELETE cascade ON UPDATE no action
  )`,
];

export async function ensureDatabaseSchema(db: Database) {
  for (const statement of statements) {
    await db.execute(sql.raw(statement));
  }
}
