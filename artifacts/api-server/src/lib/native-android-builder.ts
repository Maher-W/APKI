import { execFile } from "node:child_process";
import { createWriteStream, realpathSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import { and, asc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { apkBuildsTable, db, type BuildIcon, type BuildSourceFile } from "@workspace/db";
import { androidManifest, FRAMEWORK_ID } from "./android-project";
import { config } from "./config";
import { logger } from "./logger";
import { downloadPublicImage } from "./safe-download";

const execFileAsync = promisify(execFile);
const isWindows = process.platform === "win32";
const TEMPLATE_DIR = path.resolve(
  process.env.ANDROID_TEMPLATE_DIR?.trim() || path.join(process.cwd(), "android-template"),
);
const ICON_GENERATOR = path.resolve(
  process.env.ICON_GENERATOR_PATH?.trim() || path.join(process.cwd(), "tools", "IconGenerator.java"),
);
const PLATFORM_PACKAGE = "platforms/android-36";
const BUILD_TOOLS_PACKAGE = "build-tools/36.0.0";

// Only these variables reach Java, Gradle, and the Android CLI, so database
// credentials and server keys never enter the build processes.
const PASSTHROUGH_ENV = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "SYSTEMDRIVE", "TEMP", "TMP", "TMPDIR",
  "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
  "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES", "USERNAME", "USER",
  "LOGNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "LANG", "LC_ALL", "JAVA_HOME",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "XDG_CACHE_HOME",
]);

let workerRunning = false;
let toolchainPromise: Promise<Toolchain> | null = null;

type Toolchain = { javaPath: string; sdkPath: string; env: NodeJS.ProcessEnv };

function androidSdkRoot() {
  const configured = process.env.ANDROID_SDK_ROOT?.trim() || process.env.ANDROID_HOME?.trim();
  return path.resolve(configured || path.join(config.dataDir, "android-sdk"));
}

function androidCliDownload() {
  const arch = process.arch === "arm64" ? "arm64" : process.arch === "x64" ? "x86_64" : null;
  const platform = isWindows ? "windows" : process.platform === "darwin" ? "darwin" : process.platform === "linux" ? "linux" : null;
  if (!arch || !platform || (isWindows && arch !== "x86_64")) {
    throw new Error(`Google's Android CLI is not available for ${process.platform}/${process.arch}.`);
  }
  const fileName = isWindows ? "android.exe" : "android";
  return {
    url: `https://dl.google.com/android/cli/latest/${platform}_${arch}/${fileName}`,
    target: path.resolve(process.env.ANDROID_CLI_PATH?.trim() || path.join(config.dataDir, "tools", fileName)),
  };
}

async function pathExists(filePath: string) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function ensureAndroidCli() {
  const { url, target } = androidCliDownload();
  if (await pathExists(target)) return target;

  await mkdir(path.dirname(target), { recursive: true });
  const temporaryPath = `${target}.download`;
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download Google's Android CLI (HTTP ${response.status}).`);
  }
  await pipeline(Readable.fromWeb(response.body as WebReadableStream), createWriteStream(temporaryPath));
  const downloaded = await stat(temporaryPath);
  if (downloaded.size < 1_000_000 || downloaded.size > 250_000_000) {
    await rm(temporaryPath, { force: true });
    throw new Error("The Android CLI download had an unexpected size.");
  }
  if (!isWindows) await chmod(temporaryPath, 0o755);
  await rm(target, { force: true });
  await rename(temporaryPath, target);
  return target;
}

function buildEnvironment(sdkPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && PASSTHROUGH_ENV.has(key.toUpperCase())) env[key] = value;
  }
  env.ANDROID_HOME = sdkPath;
  env.ANDROID_SDK_ROOT = sdkPath;
  // Holds the debug signing key; keeping it stable lets new builds install over old ones.
  env.ANDROID_USER_HOME = path.join(config.dataDir, "android-user-home");
  env.GRADLE_USER_HOME = path.resolve(
    process.env.GRADLE_USER_HOME?.trim() || path.join(config.dataDir, "gradle-home"),
  );
  return env;
}

async function execute(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number } = {},
) {
  try {
    return await execFileAsync(command, args, {
      cwd: options.cwd,
      env: options.env,
      timeout: options.timeout ?? 120_000,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    const details = error as Error & { stdout?: string; stderr?: string; killed?: boolean };
    if (details.killed) {
      throw new Error(`The build took longer than ${Math.round((options.timeout ?? 0) / 60000)} minutes and was stopped.`);
    }
    const output = [details.stdout, details.stderr, details.message]
      .filter(Boolean)
      .join("\n")
      .slice(-60_000);
    throw new Error(output || "The Android build command failed.");
  }
}

async function findJava(env: NodeJS.ProcessEnv) {
  const javaHome = process.env.JAVA_HOME?.trim();
  const candidate = javaHome ? path.join(javaHome, "bin", isWindows ? "java.exe" : "java") : null;
  const javaPath = candidate && (await pathExists(candidate)) ? candidate : "java";
  let output: string;
  try {
    const result = await execute(javaPath, ["-version"], { env, timeout: 30_000 });
    output = `${result.stdout}\n${result.stderr}`;
  } catch (error) {
    throw new Error(
      `Java was not found. Install a Java 17 (or newer) JDK and set JAVA_HOME. ${error instanceof Error ? error.message.slice(0, 300) : ""}`,
    );
  }
  const major = Number(output.match(/version "(\d+)/)?.[1] ?? 0);
  if (major < 17) throw new Error(`Java 17 or newer is required; found: ${output.split("\n")[0]}`);
  return javaPath;
}

async function prepareToolchain(): Promise<Toolchain> {
  const sdkPath = androidSdkRoot();
  const env = buildEnvironment(sdkPath);
  await mkdir(sdkPath, { recursive: true });
  await mkdir(env.ANDROID_USER_HOME!, { recursive: true });
  const javaPath = await findJava(env);

  const missing: string[] = [];
  if (!(await pathExists(path.join(sdkPath, "platforms", "android-36", "android.jar")))) {
    missing.push(PLATFORM_PACKAGE);
  }
  if (!(await pathExists(path.join(sdkPath, "build-tools", "36.0.0", isWindows ? "aapt2.exe" : "aapt2")))) {
    missing.push(BUILD_TOOLS_PACKAGE);
  }
  if (missing.length > 0) {
    const cliPath = await ensureAndroidCli();
    logger.info({ packages: missing, sdkPath }, "Installing Android SDK packages");
    await execute(cliPath, ["--no-metrics", `--sdk=${sdkPath}`, "sdk", "install", ...missing], {
      env,
      timeout: config.buildTimeoutMs,
    });
  }
  return { javaPath, sdkPath, env };
}

/** Checks Java and installs the Android SDK packages once; later builds reuse them. */
export function ensureToolchain() {
  toolchainPromise ??= prepareToolchain().catch((error) => {
    toolchainPromise = null;
    throw error;
  });
  return toolchainPromise;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Keeps the compiler errors a model needs to fix the code, without server paths. */
export function summarizeFailure(error: unknown, projectDir: string) {
  let raw = error instanceof Error ? error.message : String(error);
  // Compilers print paths as plain paths or as file: URLs (with %20 for spaces).
  // Tools may print the long form of a Windows short path (DELL75~1 -> Dell 7560),
  // so match the real path too.
  const spellings = (folder: string) => {
    const forms = [folder];
    try {
      forms.push(realpathSync.native(folder));
    } catch {
      // The folder may already be gone.
    }
    return [...new Set(forms.flatMap((form) => [pathToFileURL(form).href, form, form.replaceAll("\\", "/")]))];
  };
  for (const variant of spellings(projectDir)) {
    raw = raw.replace(new RegExp(`${escapeRegExp(variant)}[\\\\/]?`, "gi"), "");
  }
  for (const dataPath of spellings(config.dataDir)) {
    raw = raw.replace(new RegExp(escapeRegExp(dataPath), "gi"), "<data>");
  }

  const lines = raw.split(/\r?\n/).map((line) => line.trimEnd()).filter((line) => line.trim());
  const important: string[] = [];
  let inWhatWentWrong = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("* What went wrong")) {
      inWhatWentWrong = true;
      continue;
    }
    if (trimmed.startsWith("* Try:") || trimmed.startsWith("* Get more help") || trimmed.startsWith("BUILD FAILED")) {
      inWhatWentWrong = false;
      continue;
    }
    if (
      inWhatWentWrong ||
      /^e: /.test(trimmed) ||
      /\.(java|kt|xml):\d+/.test(trimmed) ||
      /\berror:/i.test(trimmed) ||
      /^ERROR:/.test(trimmed) ||
      /AAPT|resource linking failed|Unresolved reference|Could not resolve|Execution failed/i.test(trimmed)
    ) {
      const noise =
        trimmed.startsWith("> Task ") ||
        trimmed.startsWith("> A failure occurred while executing") ||
        trimmed.startsWith("> Compilation error. See log");
      if (!important.includes(trimmed) && !noise) important.push(trimmed);
    }
  }
  const selected = important.length > 0 ? important.slice(0, 60) : lines.filter((line) => !line.trim().startsWith("> Task ")).slice(-30);
  return selected.join("\n").slice(0, 6_000) || "Build failed. Check the Android source and try again.";
}

function versionCode() {
  // Increases every minute, so each new build installs as an update.
  return Math.max(1, Math.floor((Date.now() - Date.UTC(2025, 0, 1)) / 60_000));
}

async function setProgress(jobId: string, progress: string) {
  await db
    .update(apkBuildsTable)
    .set({ progress, updatedAt: new Date() })
    .where(eq(apkBuildsTable.id, jobId));
}

/**
 * Gradle memory sized to this machine or container (Docker and Coolify limits
 * included), so a 4 GB server can build without running out of memory.
 * GRADLE_MAX_HEAP_MB overrides the heap size.
 */
function gradleMemory() {
  const limit = process.constrainedMemory?.() ?? 0;
  const totalMb = Math.min(os.totalmem(), limit > 0 ? limit : Infinity) / 1024 / 1024;
  const small = totalMb <= 5 * 1024;
  const configured = Number(process.env.GRADLE_MAX_HEAP_MB);
  const heapMb = configured > 0 ? Math.round(configured) : small ? 1536 : totalMb <= 7 * 1024 ? 2048 : 2560;
  return {
    heapMb,
    metaspaceMb: heapMb <= 1536 ? 512 : 768,
    // On small servers, let an idle Gradle process exit sooner to give the memory back.
    idleMs: small ? 10 * 60_000 : 30 * 60_000,
  };
}

const EMULATED_AAPT2 = "/opt/aapt2/aapt2";

/**
 * Google publishes aapt2 (the resource compiler) for Linux only as x86_64. On other
 * Linux processors, such as ARM64 servers, the Docker image provides /opt/aapt2/aapt2,
 * which runs Google's aapt2 through QEMU (deploy/self-host/README.md installs the
 * same wrapper without Docker). AAPT2_PATH points at a different aapt2.
 * Returns null when the Android Gradle plugin's own aapt2 works.
 */
async function aapt2Override() {
  const configured = process.env.AAPT2_PATH?.trim();
  if (configured) {
    // The Android Gradle plugin accepts only a path to a file named aapt2.
    if (path.basename(configured) !== (isWindows ? "aapt2.exe" : "aapt2")) {
      throw new Error("AAPT2_PATH must point to a file named aapt2.");
    }
    return configured;
  }
  if (process.platform !== "linux" || process.arch === "x64") return null;
  if (await pathExists(EMULATED_AAPT2)) return EMULATED_AAPT2;
  throw new Error(
    `This server has an ${process.arch} processor, and Google's aapt2 build tool runs only on x86_64 Linux. ` +
      "Redeploy with the latest Dockerfile, which adds an emulated aapt2 for ARM servers, or set AAPT2_PATH.",
  );
}

/** Android resource name of a file: "ic_launcher.png" and "photo.9.png" become "ic_launcher" and "photo". */
function resourceName(fileName: string) {
  return fileName.replace(/(\.9)?\.[^.]+$/, "");
}

async function listResourceFiles(resDir: string) {
  const entries: { dir: string; file: string }[] = [];
  for (const dir of await readdir(resDir).catch(() => [] as string[])) {
    for (const file of await readdir(path.join(resDir, dir)).catch(() => [] as string[])) {
      entries.push({ dir, file });
    }
  }
  return entries;
}

/** Removes ic_launcher and ic_launcher_round in every mipmap/drawable folder. */
async function removeLauncherIcons(resDir: string) {
  for (const { dir, file } of await listResourceFiles(resDir)) {
    if (/^(mipmap|drawable)(-|$)/.test(dir) && ["ic_launcher", "ic_launcher_round"].includes(resourceName(file))) {
      await rm(path.join(resDir, dir, file), { force: true });
    }
  }
}

async function drawLauncherIcon(
  jobId: string,
  projectDir: string,
  resDir: string,
  icon: BuildIcon,
  toolchain: Toolchain,
) {
  let modeArgs: string[];
  if (icon.imageUrl) {
    await setProgress(jobId, "Downloading the icon image");
    let image: Awaited<ReturnType<typeof downloadPublicImage>>;
    try {
      image = await downloadPublicImage(icon.imageUrl);
    } catch (error) {
      throw new Error(
        `Could not use the icon image ${icon.imageUrl.slice(0, 200)}: ${error instanceof Error ? error.message : String(error)}. ` +
          "Use a direct link to a PNG or JPEG image, or an icon with text instead.",
      );
    }
    const imagePath = path.join(projectDir, `icon-source.${image.kind === "jpeg" ? "jpg" : image.kind}`);
    await writeFile(imagePath, image.data);
    modeArgs = ["image", imagePath, icon.fit ?? "auto", icon.backgroundColor];
  } else {
    // Base64 keeps non-Latin text intact on Windows command lines.
    modeArgs = ["text", Buffer.from(icon.text ?? "", "utf8").toString("base64"), icon.backgroundColor, icon.textColor];
  }

  await setProgress(jobId, "Drawing the app icon");
  await removeLauncherIcons(resDir);
  try {
    await execute(
      toolchain.javaPath,
      ["-Djava.awt.headless=true", "-Dfile.encoding=UTF-8", ICON_GENERATOR, resDir, ...modeArgs],
      { env: toolchain.env, timeout: 120_000 },
    );
  } catch (error) {
    const detail = (error instanceof Error ? error.message : String(error))
      .split(/\r?\n/)
      .find((line) => /Exception|Error/.test(line));
    throw new Error(`Drawing the app icon failed: ${detail?.replace(/^.*?Exception:\s*/, "") ?? "unknown error"}`);
  }
}

async function writeProject(projectDir: string, job: typeof apkBuildsTable.$inferSelect, toolchain: Toolchain) {
  await cp(TEMPLATE_DIR, projectDir, { recursive: true });

  const memory = gradleMemory();
  const aapt2 = await aapt2Override();
  const propertiesFile = path.join(projectDir, "gradle.properties");
  await writeFile(
    propertiesFile,
    (await readFile(propertiesFile, "utf8"))
      .replace(
        /^org\.gradle\.jvmargs=.*$/m,
        `org.gradle.jvmargs=-Xmx${memory.heapMb}m -XX:MaxMetaspaceSize=${memory.metaspaceMb}m -Dfile.encoding=UTF-8`,
      )
      .replace(/^org\.gradle\.daemon\.idletimeout=.*$/m, `org.gradle.daemon.idletimeout=${memory.idleMs}`)
      .replace(/\s*$/, "\n") +
      (aapt2 ? `android.aapt2FromMavenOverride=${aapt2.replaceAll("\\", "/")}\n` : ""),
  );

  const gradleFile = path.join(projectDir, "app", "build.gradle.kts");
  const code = versionCode();
  const gradle = (await readFile(gradleFile, "utf8"))
    .replaceAll("__APPLICATION_ID__", job.applicationId)
    .replaceAll("__VERSION_CODE__", String(code))
    .replaceAll("__VERSION_NAME__", `1.0.${code}`);
  await writeFile(gradleFile, gradle);

  const sourceFiles = job.sourceFiles as BuildSourceFile[];
  const resDir = path.join(projectDir, "app", "src", "main", "res");
  const submittedResources = sourceFiles
    .map((file) => file.path.match(/^app\/src\/main\/res\/([^/]+)\/([^/]+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map(([, dir, file]) => ({ dir, name: resourceName(file) }));

  // A submitted icon replaces the default one completely; otherwise the template's
  // adaptive icon (mipmap-anydpi-v26) would still win on Android 8 and newer.
  if (
    submittedResources.some(
      ({ dir, name }) => /^(mipmap|drawable)(-|$)/.test(dir) && (name === "ic_launcher" || name === "ic_launcher_round"),
    )
  ) {
    await removeLauncherIcons(resDir);
  }
  // A submitted resource also replaces a template file of the same name in another format
  // (for example ic_launcher.png instead of ic_launcher.webp), which aapt rejects as a duplicate.
  for (const { dir, file } of await listResourceFiles(resDir)) {
    if (submittedResources.some((resource) => resource.dir === dir && resource.name === resourceName(file))) {
      await rm(path.join(resDir, dir, file), { force: true });
    }
  }

  for (const file of sourceFiles) {
    const destination = path.resolve(projectDir, file.path);
    if (!destination.startsWith(`${projectDir}${path.sep}`)) {
      throw new Error("A source file resolved outside the generated project.");
    }
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(
      destination,
      file.encoding === "base64" ? Buffer.from(file.content, "base64") : file.content,
    );
  }

  if (job.icon) {
    await drawLauncherIcon(job.id, projectDir, resDir, job.icon, toolchain);
  }

  const hasRoundIcon = (await listResourceFiles(resDir)).some(
    ({ dir, file }) => /^(mipmap|drawable)(-|$)/.test(dir) && resourceName(file) === "ic_launcher_round",
  );
  await writeFile(
    path.join(projectDir, "app", "src", "main", "AndroidManifest.xml"),
    androidManifest(job.name, job.permissions ?? [], hasRoundIcon),
  );
}

async function buildOne(jobId: string) {
  const [job] = await db.select().from(apkBuildsTable).where(eq(apkBuildsTable.id, jobId)).limit(1);
  if (!job || job.status !== "queued") return;

  // Short folder names keep Windows paths under the 260-character limit.
  const projectDir = path.join(config.buildRoot, job.id.slice(0, 8));
  await db
    .update(apkBuildsTable)
    .set({ status: "building", progress: "Checking Android build tools", updatedAt: new Date() })
    .where(eq(apkBuildsTable.id, job.id));

  const startedAt = Date.now();
  try {
    await mkdir(config.buildRoot, { recursive: true });
    await mkdir(config.apkRoot, { recursive: true });
    await rm(projectDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
    const toolchainStarted = Date.now();
    const toolchain = await ensureToolchain();
    if (Date.now() - toolchainStarted > 5_000) {
      logger.info({ seconds: Math.round((Date.now() - toolchainStarted) / 1000) }, "Android SDK ready");
    }

    await setProgress(job.id, "Preparing Android project");
    await writeProject(projectDir, job, toolchain);

    await setProgress(job.id, "Compiling APK");
    const wrapperJar = path.join(projectDir, "gradle", "wrapper", "gradle-wrapper.jar");
    await execute(
      toolchain.javaPath,
      [
        "-Xmx64m",
        "-Xms64m",
        "-Dorg.gradle.appname=gradlew",
        "-classpath",
        wrapperJar,
        "org.gradle.wrapper.GradleWrapperMain",
        "assembleDebug",
        "--console=plain",
        "--quiet",
        "--warning-mode=none",
        config.gradleDaemon ? "--daemon" : "--no-daemon",
      ],
      { cwd: projectDir, env: toolchain.env, timeout: config.buildTimeoutMs },
    );

    const builtApk = path.join(projectDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    const artifactName = `${job.id}.apk`;
    await copyFile(builtApk, path.join(config.apkRoot, artifactName));
    await db
      .update(apkBuildsTable)
      .set({
        status: "succeeded",
        progress: "APK ready to install",
        errorMessage: null,
        apkPath: artifactName,
        sourceFiles: [],
        updatedAt: new Date(),
      })
      .where(eq(apkBuildsTable.id, job.id));
    logger.info(
      { buildId: job.id, framework: FRAMEWORK_ID, seconds: Math.round((Date.now() - startedAt) / 1000) },
      "Android APK build succeeded",
    );
  } catch (error) {
    const message = summarizeFailure(error, projectDir);
    await db
      .update(apkBuildsTable)
      .set({
        status: "failed",
        progress: "Build failed",
        errorMessage: message,
        sourceFiles: [],
        updatedAt: new Date(),
      })
      .where(eq(apkBuildsTable.id, job.id));
    logger.warn({ buildId: job.id, error: message.slice(0, 2_000) }, "Android APK build failed");
  } finally {
    await rm(projectDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }).catch(() => undefined);
  }
}

export async function startQueuedBuilds() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (true) {
      const [nextJob] = await db
        .select({ id: apkBuildsTable.id })
        .from(apkBuildsTable)
        .where(eq(apkBuildsTable.status, "queued"))
        .orderBy(asc(apkBuildsTable.createdAt))
        .limit(1);
      if (!nextJob) break;
      await buildOne(nextJob.id);
    }
  } catch (error) {
    logger.error({ err: error }, "APK build queue stopped unexpectedly");
  } finally {
    workerRunning = false;
  }
}

export async function resumeInterruptedBuilds() {
  await db
    .update(apkBuildsTable)
    .set({ status: "queued", progress: "Resuming after server restart", updatedAt: new Date() })
    .where(eq(apkBuildsTable.status, "building"));
  void startQueuedBuilds();
}

/** Deletes expired APKs, APKs whose build record is gone, and leftover build folders. */
export async function cleanupBuildFiles() {
  const cutoff = new Date(Date.now() - config.apkRetentionDays * 24 * 60 * 60 * 1000);
  const expired = await db
    .update(apkBuildsTable)
    .set({ apkPath: null, progress: `APK removed after ${config.apkRetentionDays} days` })
    .where(and(isNotNull(apkBuildsTable.apkPath), lt(apkBuildsTable.updatedAt, cutoff)))
    .returning({ id: apkBuildsTable.id });
  for (const { id } of expired) {
    await rm(path.join(config.apkRoot, `${id}.apk`), { force: true });
  }

  const files = await readdir(config.apkRoot).catch(() => [] as string[]);
  const ids = files.filter((file) => /^[0-9a-f-]{36}\.apk$/.test(file)).map((file) => file.slice(0, 36));
  if (ids.length > 0) {
    const kept = new Set(
      (
        await db
          .select({ id: apkBuildsTable.id })
          .from(apkBuildsTable)
          .where(and(inArray(apkBuildsTable.id, ids), isNotNull(apkBuildsTable.apkPath)))
      ).map((row) => row.id),
    );
    for (const id of ids) {
      if (!kept.has(id)) await rm(path.join(config.apkRoot, `${id}.apk`), { force: true });
    }
  }

  if (!workerRunning) {
    for (const entry of await readdir(config.buildRoot).catch(() => [] as string[])) {
      await rm(path.join(config.buildRoot, entry), { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export async function readBuildOutput(jobId: string, artifactName: string) {
  const safeArtifactName = path.basename(artifactName);
  if (safeArtifactName !== `${jobId}.apk`) return null;
  const filePath = path.join(config.apkRoot, safeArtifactName);
  try {
    const info = await stat(filePath);
    return { filePath, size: info.size };
  } catch {
    return null;
  }
}
