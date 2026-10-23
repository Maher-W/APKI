import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request } from "express";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import {
  apkBuildsTable,
  db,
  mcpSessionsTable,
  type BuildSourceFile,
} from "@workspace/db";
import { CreateMcpSessionResponse } from "@workspace/api-zod";
import { findSessionByToken, findSessionFromAuthorization, hashMcpToken } from "../lib/mcp-auth";
import { startQueuedBuilds } from "../lib/native-android-builder";
import { logger } from "../lib/logger";

const router: IRouter = Router();
const FRAMEWORK_ID = "android-native-kotlin-java";
const SESSION_LIMIT = 5;
const SESSION_WINDOW_MS = 60 * 60 * 1000;
const sessionRequests = new Map<string, { startedAt: number; count: number }>();
const APPLICATION_ID_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const SOURCE_LIMIT_BYTES = 3 * 1024 * 1024;
const SOURCE_LIMIT_FILES = 50;

function configuredPublicHost() {
  const configuredUrl = process.env.PUBLIC_BASE_URL?.trim();
  if (!configuredUrl) return null;

  let url: URL;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error("PUBLIC_BASE_URL must be a complete HTTPS origin, such as https://builder.example.com.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("PUBLIC_BASE_URL must be an HTTPS origin without a path.");
  }
  return url.origin;
}

const publicBaseUrl = configuredPublicHost();

type BuildInput = {
  name: string;
  applicationId: string;
  files: BuildSourceFile[];
};

function publicHost(request: Request) {
  if (publicBaseUrl) return publicBaseUrl;
  const forwardedHost = request.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.get("host");
  if (!host || !/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host)) {
    throw new Error("The public host could not be determined for the MCP connection.");
  }
  const forwardedProtocol = request.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProtocol === "http" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
    ? "http"
    : "https";
  return `${protocol}://${host}`;
}

function safeName(value: string): string {
  return value.replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, 60);
}

function validResourcePath(filePath: string) {
  const match = filePath.match(/^app\/src\/main\/res\/([^/]+)\/([^/]+)$/);
  if (!match) return false;
  const [, resourceDir, filename] = match;
  const validDir =
    /^(drawable|mipmap|raw|font|xml|values)(-[a-z0-9-]+)?$/.test(resourceDir);
  const validFilename = /^[a-z0-9_.-]+$/.test(filename);
  const ext = filename.split(".").pop()?.toLowerCase();
  const supportedExtensions = new Set([
    "xml",
    "png",
    "webp",
    "jpg",
    "jpeg",
    "json",
    "ttf",
    "otf",
  ]);
  return validDir && validFilename && supportedExtensions.has(ext ?? "");
}

function validateProjectFiles(
  rawFiles: unknown,
  applicationId: string,
): { files: BuildSourceFile[]; error?: string } {
  if (!Array.isArray(rawFiles) || rawFiles.length < 1 || rawFiles.length > SOURCE_LIMIT_FILES) {
    return { files: [], error: `Send between 1 and ${SOURCE_LIMIT_FILES} source files.` };
  }

  const packagePath = applicationId.replaceAll(".", "/");
  const sourcePrefix = `app/src/main/java/${packagePath}/`;
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  const files: BuildSourceFile[] = [];

  for (const value of rawFiles) {
    if (!value || typeof value !== "object") {
      return { files: [], error: "Each file must include a path and content." };
    }
    const file = value as Record<string, unknown>;
    if (
      typeof file.path !== "string" ||
      typeof file.content !== "string" ||
      (file.encoding !== undefined && file.encoding !== "utf8" && file.encoding !== "base64")
    ) {
      return { files: [], error: "Each file needs a path, text content, and optional utf8/base64 encoding." };
    }

    const filePath = file.path;
    if (
      filePath.length > 240 ||
      filePath.startsWith("/") ||
      filePath.includes("\\") ||
      filePath.split("/").some((part) => part === "." || part === ".." || part.length === 0) ||
      seenPaths.has(filePath)
    ) {
      return { files: [], error: `Invalid or duplicate source path: ${filePath.slice(0, 100)}` };
    }

    const isJavaSource =
      filePath.startsWith(sourcePrefix) && /\.(kt|java)$/.test(filePath);
    const isResource = validResourcePath(filePath);
    const isAsset =
      /^app\/src\/main\/assets\/[A-Za-z0-9_.@/-]+$/.test(filePath) &&
      !filePath.split("/").some((part) => part === "." || part === "..");
    if (!isJavaSource && !isResource && !isAsset) {
      return {
        files: [],
        error:
          "Only Kotlin/Java source in the app package, Android res files, and app assets are accepted. Build scripts, manifests, and Gradle files are protected.",
      };
    }

    const encoding = (file.encoding as "utf8" | "base64" | undefined) ?? "utf8";
    if (encoding === "base64") {
      const decoded = Buffer.from(file.content, "base64");
      if (decoded.toString("base64").replace(/=+$/, "") !== file.content.replace(/=+$/, "")) {
        return { files: [], error: `Invalid base64 content in ${filePath}.` };
      }
      totalBytes += decoded.byteLength;
    } else {
      totalBytes += Buffer.byteLength(file.content, "utf8");
    }

    if (totalBytes > SOURCE_LIMIT_BYTES) {
      return { files: [], error: "The total project source and assets must be 3 MB or smaller." };
    }

    seenPaths.add(filePath);
    files.push({ path: filePath, content: file.content, encoding });
  }

  const activityPath = `${sourcePrefix}MainActivity.`;
  if (
    !files.some(
      (file) =>
        (file.path === `${activityPath}kt` || file.path === `${activityPath}java`) &&
        file.encoding !== "base64",
    )
  ) {
    return {
      files: [],
      error: `Include MainActivity.kt or MainActivity.java under ${sourcePrefix}.`,
    };
  }
  return { files };
}

function summarizeBuild(job: typeof apkBuildsTable.$inferSelect) {
  return {
    id: job.id,
    name: job.name,
    applicationId: job.applicationId,
    framework: job.framework,
    status: job.status,
    progress: job.progress,
    errorMessage: job.errorMessage,
    fileCount: job.fileCount,
    apkAvailable: job.status === "succeeded" && Boolean(job.apkPath),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

const mcpTools = [
  {
    name: "get_supported_builders",
    description:
      "List app formats this builder can compile. Currently it supports native Android Kotlin or Java apps using the fixed Android Compose template; Flutter, Expo, iOS, and desktop projects are not supported yet.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "submit_android_project",
    description:
      "Submit a complete native Android Kotlin/Java app project for cloud APK compilation. Include app/src/main/java/<applicationId package path>/MainActivity.kt or MainActivity.java and any other source/resources. Text files use utf8; binary assets use base64. Do not send Gradle files, build scripts, or AndroidManifest.xml: the builder supplies a fixed, safe Android project template. The job runs asynchronously; use get_build_status to check it.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "App display name, up to 60 characters." },
        applicationId: {
          type: "string",
          description: "Lowercase Android package name, e.g. com.example.myapp.",
        },
        files: {
          type: "array",
          description: "App source files, Android resources, and assets.",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              content: { type: "string" },
              encoding: { type: "string", enum: ["utf8", "base64"] },
            },
            required: ["path", "content"],
            additionalProperties: false,
          },
        },
      },
      required: ["name", "applicationId", "files"],
      additionalProperties: false,
    },
  },
  {
    name: "list_builds",
    description: "List recent APK builds for this phone installation.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_build_status",
    description: "Get the status and any compiler error for a submitted APK build.",
    inputSchema: {
      type: "object",
      properties: { buildId: { type: "string", description: "Build UUID returned by submit_android_project." } },
      required: ["buildId"],
      additionalProperties: false,
    },
  },
];

function rpcResponse(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toolResult(id: unknown, result: unknown, isError = false) {
  return rpcResponse(id, {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
    ...(isError ? { isError: true } : {}),
  });
}

async function createBuild(sessionId: string, args: Record<string, unknown>) {
  const name = typeof args.name === "string" ? safeName(args.name) : "";
  const applicationId = typeof args.applicationId === "string" ? args.applicationId.trim() : "";
  if (!name) return { error: "Provide an app name using letters, numbers, spaces, dots, hyphens, or underscores." };
  if (!APPLICATION_ID_PATTERN.test(applicationId) || applicationId.length > 190) {
    return { error: "applicationId must be a lowercase Android package name, such as com.example.myapp." };
  }
  const validated = validateProjectFiles(args.files, applicationId);
  if (validated.error) return { error: validated.error };

  const [active] = await db
    .select({ value: count() })
    .from(apkBuildsTable)
    .where(and(eq(apkBuildsTable.sessionId, sessionId), inArray(apkBuildsTable.status, ["queued", "building"])));
  if ((active?.value ?? 0) > 0) {
    return { error: "This phone already has a build in progress. Wait for it to finish before submitting another." };
  }
  const [daily] = await db
    .select({ value: count() })
    .from(apkBuildsTable)
    .where(
      and(
        eq(apkBuildsTable.sessionId, sessionId),
        gte(apkBuildsTable.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    );
  if ((daily?.value ?? 0) >= 10) {
    return { error: "This phone has reached the limit of 10 builds in 24 hours." };
  }

  const [job] = await db
    .insert(apkBuildsTable)
    .values({
      sessionId,
      name,
      applicationId,
      framework: FRAMEWORK_ID,
      status: "queued",
      progress: "Waiting for the Android build worker",
      sourceFiles: validated.files,
      fileCount: validated.files.length,
    })
    .returning();
  void startQueuedBuilds();
  return { build: summarizeBuild(job) };
}

router.post("/mcp/sessions", async (request, response) => {
  const clientKey = request.ip || "unknown";
  const now = Date.now();
  const previous = sessionRequests.get(clientKey);
  if (previous && now - previous.startedAt < SESSION_WINDOW_MS && previous.count >= SESSION_LIMIT) {
    response.status(429).json({ error: "Too many connection requests. Try again later." });
    return;
  }
  if (!previous || now - previous.startedAt >= SESSION_WINDOW_MS) {
    sessionRequests.set(clientKey, { startedAt: now, count: 1 });
  } else {
    previous.count += 1;
  }

  const token = randomBytes(32).toString("base64url");
  try {
    const [session] = await db
      .insert(mcpSessionsTable)
      .values({ tokenHash: hashMcpToken(token) })
      .returning();
    const endpoint = `${publicHost(request)}/api/mcp/v1/${token}`;
    const payload = CreateMcpSessionResponse.parse({
      id: session.id,
      endpoint,
      supportedFrameworks: [FRAMEWORK_ID],
      createdAt: session.createdAt.toISOString(),
      token,
    });
    response.status(201).json(payload);
  } catch (error) {
    logger.error({ err: error }, "Could not create Gemini MCP session");
    response.status(500).json({ error: "Could not create the Gemini connection." });
  }
});

router.get("/mcp/session", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const bearer = request.get("authorization")?.slice("Bearer ".length) ?? "";
  response.json({
    id: session.id,
    endpoint: `${publicHost(request)}/api/mcp/v1/${bearer}`,
    supportedFrameworks: [FRAMEWORK_ID],
    createdAt: session.createdAt.toISOString(),
  });
});

router.delete("/mcp/session", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  await db.delete(mcpSessionsTable).where(eq(mcpSessionsTable.id, session.id));
  response.status(204).end();
});

router.post("/mcp/v1/:token", async (request, response) => {
  const token = request.params.token;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    response.status(401).json({ error: "Invalid MCP connection token." });
    return;
  }
  const session = await findSessionByToken(token);
  if (!session) {
    response.status(401).json({ error: "Invalid MCP connection token." });
    return;
  }
  await db
    .update(mcpSessionsTable)
    .set({ lastSeenAt: new Date() })
    .where(eq(mcpSessionsTable.id, session.id));

  const body = request.body as Record<string, unknown> | undefined;
  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    response.status(200).json(rpcError(body?.id ?? null, -32600, "Invalid JSON-RPC request."));
    return;
  }
  const id = body.id;
  const method = body.method;

  if (method.startsWith("notifications/")) {
    response.status(202).end();
    return;
  }
  if (method === "initialize") {
    response.json(
      rpcResponse(id, {
        protocolVersion: "2025-03-26",
        capabilities: { tools: { listChanged: false }, resources: {} },
        serverInfo: { name: "gemini-apk-builder", version: "1.0.0" },
      }),
    );
    return;
  }
  if (method === "ping") {
    response.json(rpcResponse(id, {}));
    return;
  }
  if (method === "tools/list") {
    response.json(rpcResponse(id, { tools: mcpTools }));
    return;
  }
  if (method === "resources/list") {
    response.json(rpcResponse(id, { resources: [] }));
    return;
  }
  if (method === "prompts/list") {
    response.json(rpcResponse(id, { prompts: [] }));
    return;
  }
  if (method !== "tools/call") {
    response.json(rpcError(id, -32601, `Method not found: ${method}`));
    return;
  }

  const params = (body.params ?? {}) as Record<string, unknown>;
  const toolName = params.name;
  const args = (params.arguments ?? {}) as Record<string, unknown>;
  try {
    if (toolName === "get_supported_builders") {
      response.json(
        toolResult(id, {
          supported: [
            {
              id: FRAMEWORK_ID,
              label: "Native Android Kotlin / Java",
              available: true,
              details:
                "Fixed Android Gradle template with Kotlin/Compose and Java source support. Other frameworks are not enabled yet.",
            },
          ],
        }),
      );
      return;
    }
    if (toolName === "submit_android_project") {
      const result = await createBuild(session.id, args);
      response.json(toolResult(id, result, "error" in result));
      return;
    }
    if (toolName === "list_builds") {
      const jobs = await db
        .select()
        .from(apkBuildsTable)
        .where(eq(apkBuildsTable.sessionId, session.id))
        .orderBy(desc(apkBuildsTable.createdAt))
        .limit(25);
      response.json(toolResult(id, { builds: jobs.map(summarizeBuild) }));
      return;
    }
    if (toolName === "get_build_status") {
      if (typeof args.buildId !== "string") {
        response.json(toolResult(id, { error: "Provide a buildId." }, true));
        return;
      }
      const [job] = await db
        .select()
        .from(apkBuildsTable)
        .where(and(eq(apkBuildsTable.id, args.buildId), eq(apkBuildsTable.sessionId, session.id)))
        .limit(1);
      if (!job) {
        response.json(toolResult(id, { error: "Build not found." }, true));
        return;
      }
      response.json(toolResult(id, summarizeBuild(job)));
      return;
    }
    response.json(toolResult(id, { error: `Unknown tool: ${String(toolName)}` }, true));
  } catch (error) {
    logger.error({ err: error, sessionId: session.id }, "Gemini MCP tool failed");
    response.json(toolResult(id, { error: "The MCP tool failed unexpectedly." }, true));
  }
});

export default router;
