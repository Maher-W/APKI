import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export interface BuildSourceFile {
  path: string;
  content: string;
  encoding?: "utf8" | "base64";
}

/** Launcher icon made by the builder: text on a colored background, or an image from a link. */
export interface BuildIcon {
  text?: string;
  imageUrl?: string;
  /** cover: the image fills the icon; contain: the whole image sits on the background color. */
  fit?: "cover" | "contain";
  backgroundColor: string;
  textColor: string;
}

export const mcpSessionsTable = pgTable("apk_mcp_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const apkBuildsTable = pgTable(
  "apk_builds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => mcpSessionsTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    applicationId: text("application_id").notNull(),
    framework: text("framework").notNull(),
    status: text("status").notNull().default("queued"),
    progress: text("progress").notNull().default("Queued"),
    errorMessage: text("error_message"),
    fileCount: integer("file_count").notNull(),
    sourceFiles: jsonb("source_files").$type<BuildSourceFile[]>().notNull(),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    icon: jsonb("icon").$type<BuildIcon>(),
    apkPath: text("apk_path"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("apk_builds_session_created_idx").on(
      table.sessionId,
      table.createdAt,
    ),
    index("apk_builds_status_created_idx").on(table.status, table.createdAt),
  ],
);
