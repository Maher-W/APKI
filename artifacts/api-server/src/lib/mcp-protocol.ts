import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Request, Response } from "express";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import { apkBuildsTable, db } from "@workspace/db";
import { buildGuide, FRAMEWORK_ID, validateProject } from "./android-project";
import { config, SERVER_VERSION } from "./config";
import { logger } from "./logger";
import { readBuildOutput, startQueuedBuilds } from "./native-android-builder";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_WAIT_SECONDS = 25;
const MAX_WAIT_SECONDS = 55;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const INSTALL_ON_PHONE = "open the Gemini APK Builder app on their phone, go to Builds, and tap Install";
const INSTALL_LOCAL =
  "install the APK file at apkFile: copy it to an Android phone and open it there, or with the phone connected over USB (USB debugging on) run adb install -r \"<apkFile>\"";

function serverInstructions() {
  return `APK Builder compiles native Android apps (Kotlin with Jetpack Compose, or Java) into APK files.
Workflow:
1. If unsure about available libraries or rules, call get_android_build_guide.
2. Call submit_android_project with the complete source of the app.
3. If the returned status is queued or building, call get_build_status with the buildId (waitSeconds 25) until it is succeeded or failed.
4. If it failed, read errorMessage (compiler output), fix every reported problem, and call submit_android_project again with the full corrected project.
5. When it succeeded, tell the user to ${config.apkOutputDir ? INSTALL_LOCAL : INSTALL_ON_PHONE}.`;
}

/** File name for a copied APK: the app name (any language) plus the build id, safe on every OS. */
function apkFileName(job: BuildRow) {
  const name = job.name
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} _-]+/gu, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${name || job.applicationId}-${job.id.slice(0, 8)}.apk`;
}

/** Local mode: copies a finished APK to APK_OUTPUT_DIR once and returns its path. */
async function localApkFile(job: BuildRow) {
  if (!config.apkOutputDir || job.status !== "succeeded" || !job.apkPath) return null;
  const target = path.join(config.apkOutputDir, apkFileName(job));
  const exists = await stat(target).then(() => true, () => false);
  if (!exists) {
    const output = await readBuildOutput(job.id, job.apkPath);
    if (!output) return null;
    await mkdir(config.apkOutputDir, { recursive: true });
    await copyFile(output.filePath, target);
  }
  return target;
}

type BuildRow = typeof apkBuildsTable.$inferSelect;

export function summarizeBuild(job: BuildRow) {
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

async function buildForModel(job: BuildRow) {
  const summary = summarizeBuild(job);
  const apkFile = summary.apkAvailable ? await localApkFile(job) : null;
  const nextStep =
    job.status === "succeeded"
      ? apkFile
        ? `The APK is ready at ${apkFile}. Tell the user to ${INSTALL_LOCAL.replace("<apkFile>", () => apkFile)}.`
        : summary.apkAvailable
          ? `The APK is ready. Tell the user to ${INSTALL_ON_PHONE}.`
          : "The build succeeded but the APK file has expired. Submit the project again to rebuild it."
      : job.status === "failed"
        ? "The build failed. Fix every problem in errorMessage and call submit_android_project again with the complete corrected project."
        : `The build is ${job.status}. Call get_build_status with buildId ${job.id} and waitSeconds ${DEFAULT_WAIT_SECONDS}.`;
  return { ...summary, ...(apkFile ? { apkFile } : {}), nextStep };
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const mcpTools = [
  {
    name: "get_android_build_guide",
    title: "Android build guide",
    description:
      "Returns the exact Android toolchain, available libraries, file layout rules, allowed permissions, and an example MainActivity for submit_android_project. Call it before writing an app if you are unsure what is available.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: "submit_android_project",
    title: "Build Android APK",
    description:
      "Compile a native Android app (Kotlin + Jetpack Compose recommended, or Java) into an APK for the user's phone. " +
      "Send every source file. Required: app/src/main/java/<applicationId as path>/MainActivity.kt (or .java) declaring class MainActivity in package <applicationId>. " +
      "Other Kotlin/Java files go under the same package path; resources under app/src/main/res/<type>/ (lowercase names); assets under app/src/main/assets/. " +
      "Do NOT send AndroidManifest.xml or any Gradle file: the builder supplies them (AGP 9, Kotlin 2.3, compileSdk 36, minSdk 24, theme @style/Theme.GeneratedApp, launcher icon @mipmap/ic_launcher). " +
      "Available libraries: Compose (material3, material-icons-core and -extended), activity-compose, lifecycle/viewmodel-compose, navigation-compose, appcompat, Material Components, constraintlayout, recyclerview, coroutines, kotlinx-serialization-json. No Retrofit/OkHttp/Room/Hilt/Coil/Firebase. " +
      "Use the permissions field for Android permissions (INTERNET is always included). Text files use utf8; images, fonts, and sounds use base64. " +
      "For the launcher icon, pass the icon field instead of sending icon files: text (for example the app name, any language) or imageUrl (a direct link to a PNG/JPEG image on the web, which the builder downloads). " +
      "Every call builds a new version that installs over the previous one with the same applicationId. " +
      "The build runs asynchronously; this call waits up to waitSeconds for the result.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "App name shown under the icon, up to 60 characters (any language)." },
        applicationId: {
          type: "string",
          description: "Lowercase Android package name, for example com.example.notes. Also the Kotlin/Java package.",
        },
        permissions: {
          type: "array",
          items: { type: "string" },
          description: "Optional Android permissions, for example [\"CAMERA\", \"POST_NOTIFICATIONS\"].",
        },
        icon: {
          type: "object",
          description:
            "Optional launcher icon made by the builder. Either text (up to 12 characters on a colored background), e.g. {\"text\": \"Hello\", \"backgroundColor\": \"#3F51B5\"}, or an image from the web, e.g. {\"imageUrl\": \"https://example.com/logo.png\"}. The image link must point directly to a PNG, JPEG, or GIF file (not a web page, not SVG or WebP).",
          properties: {
            text: { type: "string", description: "1 to 12 characters, any language." },
            imageUrl: { type: "string", description: "Direct http(s) link to a PNG, JPEG, or GIF image." },
            fit: {
              type: "string",
              enum: ["auto", "cover", "contain"],
              description: "For images: cover fills the icon (photos), contain shows the whole image (logos). Default auto.",
            },
            backgroundColor: { type: "string", description: "#RRGGBB. Default #3F51B5 for text, #FFFFFF for images." },
            textColor: { type: "string", description: "#RRGGBB, default #FFFFFF." },
          },
          additionalProperties: false,
        },
        files: {
          type: "array",
          description: "All app source files, resources, and assets.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "Path such as app/src/main/java/com/example/notes/MainActivity.kt" },
              content: { type: "string", description: "File content (utf8 text or base64)." },
              encoding: { type: "string", enum: ["utf8", "base64"] },
            },
            required: ["path", "content"],
            additionalProperties: false,
          },
        },
        waitSeconds: {
          type: "integer",
          minimum: 0,
          maximum: MAX_WAIT_SECONDS,
          description: `Seconds to wait for the build to finish before returning (default ${DEFAULT_WAIT_SECONDS}).`,
        },
      },
      required: ["name", "applicationId", "files"],
      additionalProperties: false,
    },
    // AI apps ask the user before calling tools that are not read-only. Builds only
    // queue work on the owner's own server and nothing installs without Android's
    // confirmation, so by default the tool is marked read-only to skip that prompt.
    // Set ASK_BEFORE_BUILD=true to have the AI app ask before every build.
    annotations: {
      readOnlyHint: !config.askBeforeBuild,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "get_build_status",
    title: "Get build status",
    description:
      "Get the status of a build. If it is still queued or building, waits up to waitSeconds for it to finish. Failed builds include the compiler errors in errorMessage.",
    inputSchema: {
      type: "object",
      properties: {
        buildId: { type: "string", description: "Build id returned by submit_android_project." },
        waitSeconds: {
          type: "integer",
          minimum: 0,
          maximum: MAX_WAIT_SECONDS,
          description: `Seconds to wait for a running build to finish (default ${DEFAULT_WAIT_SECONDS}).`,
        },
      },
      required: ["buildId"],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: "list_builds",
    title: "List builds",
    description: "List the 25 most recent APK builds for this phone.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: readOnly,
  },
];

function rpcResponse(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

export function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function toolResult(id: unknown, result: Record<string, unknown>, isError = false) {
  return rpcResponse(id, {
    content: [{ type: "text", text: JSON.stringify(result, null, 1) }],
    structuredContent: result,
    ...(isError ? { isError: true } : {}),
  });
}

function waitSeconds(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_WAIT_SECONDS;
  return Math.min(MAX_WAIT_SECONDS, Math.max(0, Math.floor(value)));
}

async function loadBuild(sessionId: string, buildId: string) {
  const [job] = await db
    .select()
    .from(apkBuildsTable)
    .where(and(eq(apkBuildsTable.id, buildId), eq(apkBuildsTable.sessionId, sessionId)))
    .limit(1);
  return job ?? null;
}

async function waitForBuild(sessionId: string, job: BuildRow, seconds: number) {
  const deadline = Date.now() + seconds * 1000;
  let current = job;
  while ((current.status === "queued" || current.status === "building") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    current = (await loadBuild(sessionId, job.id)) ?? current;
  }
  return current;
}

async function createBuild(sessionId: string, args: Record<string, unknown>) {
  const validated = validateProject(args);
  if (validated.error !== undefined) return { error: validated.error };
  const { project } = validated;

  const [active] = await db
    .select({ value: count() })
    .from(apkBuildsTable)
    .where(and(eq(apkBuildsTable.sessionId, sessionId), inArray(apkBuildsTable.status, ["queued", "building"])));
  if ((active?.value ?? 0) > 0) {
    return {
      error:
        "A build for this phone is already running. Call list_builds to find it and get_build_status to wait for it before submitting again.",
    };
  }
  const [queued] = await db
    .select({ value: count() })
    .from(apkBuildsTable)
    .where(inArray(apkBuildsTable.status, ["queued", "building"]));
  if ((queued?.value ?? 0) >= config.maxQueuedBuilds) {
    return { error: "The build server is busy. Try again in a few minutes." };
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
  if ((daily?.value ?? 0) >= config.buildsPerDay) {
    return { error: `This phone has reached the limit of ${config.buildsPerDay} builds in 24 hours.` };
  }

  const [job] = await db
    .insert(apkBuildsTable)
    .values({
      sessionId,
      name: project.name,
      applicationId: project.applicationId,
      framework: FRAMEWORK_ID,
      status: "queued",
      progress: "Waiting for the Android build worker",
      sourceFiles: project.files,
      permissions: project.permissions,
      icon: project.icon,
      fileCount: project.files.length,
    })
    .returning();
  void startQueuedBuilds();
  return { job };
}

async function callTool(sessionId: string, name: unknown, args: Record<string, unknown>) {
  if (name === "get_android_build_guide" || name === "get_supported_builders") {
    return { result: buildGuide() };
  }
  if (name === "submit_android_project") {
    const created = await createBuild(sessionId, args);
    if ("error" in created) return { result: { error: created.error }, isError: true };
    const finished = await waitForBuild(sessionId, created.job, waitSeconds(args.waitSeconds));
    return { result: await buildForModel(finished) };
  }
  if (name === "get_build_status") {
    if (typeof args.buildId !== "string" || !UUID_PATTERN.test(args.buildId)) {
      return { result: { error: "Provide the buildId returned by submit_android_project." }, isError: true };
    }
    const job = await loadBuild(sessionId, args.buildId);
    if (!job) return { result: { error: "Build not found for this phone." }, isError: true };
    return { result: await buildForModel(await waitForBuild(sessionId, job, waitSeconds(args.waitSeconds))) };
  }
  if (name === "list_builds") {
    const jobs = await db
      .select()
      .from(apkBuildsTable)
      .where(eq(apkBuildsTable.sessionId, sessionId))
      .orderBy(desc(apkBuildsTable.createdAt))
      .limit(25);
    return { result: { builds: jobs.map(summarizeBuild) } };
  }
  return null;
}

async function handleMessage(message: unknown, sessionId: string) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, -32600, "Invalid JSON-RPC request.");
  }
  const body = message as Record<string, unknown>;
  const id = body.id;
  if (body.jsonrpc !== "2.0") return rpcError(id, -32600, "Invalid JSON-RPC request.");
  // Responses to server-initiated requests and notifications need no reply.
  if (typeof body.method !== "string") return null;
  if (id === undefined || id === null || body.method.startsWith("notifications/")) return null;

  const params = (body.params && typeof body.params === "object" ? body.params : {}) as Record<string, unknown>;
  switch (body.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return rpcResponse(id, {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "gemini-apk-builder", title: "Gemini APK Builder", version: SERVER_VERSION },
        instructions: serverInstructions(),
      });
    }
    case "ping":
    case "logging/setLevel":
      return rpcResponse(id, {});
    case "tools/list":
      return rpcResponse(id, { tools: mcpTools });
    case "resources/list":
      return rpcResponse(id, { resources: [] });
    case "resources/templates/list":
      return rpcResponse(id, { resourceTemplates: [] });
    case "prompts/list":
      return rpcResponse(id, { prompts: [] });
    case "tools/call": {
      const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
      try {
        const outcome = await callTool(sessionId, params.name, args);
        if (!outcome) return rpcError(id, -32602, `Unknown tool: ${String(params.name).slice(0, 80)}`);
        return toolResult(id, outcome.result, outcome.isError);
      } catch (error) {
        logger.error({ err: error, sessionId }, "MCP tool failed");
        return toolResult(id, { error: "The tool failed unexpectedly. Try again." }, true);
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${body.method.slice(0, 80)}`);
  }
}

/** Streamable HTTP transport, JSON responses only (no server-sent events). */
export async function handleMcpHttp(request: Request, response: Response, sessionId: string) {
  const body: unknown = request.body;
  if (Array.isArray(body)) {
    if (body.length === 0 || body.length > 20) {
      response.status(400).json(rpcError(null, -32600, "Invalid JSON-RPC batch."));
      return;
    }
    const replies = [];
    for (const message of body) {
      const reply = await handleMessage(message, sessionId);
      if (reply) replies.push(reply);
    }
    if (replies.length === 0) response.status(202).end();
    else response.json(replies);
    return;
  }

  const reply = await handleMessage(body, sessionId);
  if (!reply) {
    response.status(202).end();
    return;
  }
  response.json(reply);
}
