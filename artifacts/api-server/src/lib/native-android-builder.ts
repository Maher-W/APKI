import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { asc, eq } from "drizzle-orm";
import { apkBuildsTable, db, type BuildSourceFile } from "@workspace/db";
import { logger } from "./logger";

const execFileAsync = promisify(execFile);
const BUILD_ROOT = path.resolve(process.cwd(), "../../generated-artifacts/android-builds");
const APK_ROOT = path.resolve(process.cwd(), "../../generated-artifacts/apks");
const FRAMEWORK_ID = "android-native-kotlin-java";
const BUILD_TIMEOUT_MS = 12 * 60 * 1000;

let workerRunning = false;

function androidHome() {
  return process.env.ANDROID_SDK_ROOT ?? process.env.ANDROID_HOME ?? path.join(os.homedir(), "Android", "Sdk");
}

function androidCliPath() {
  return process.env.ANDROID_CLI_PATH ?? path.join(os.homedir(), ".local", "bin", "android");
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
  const cliPath = androidCliPath();
  if (await pathExists(cliPath)) return cliPath;

  const downloadUrl = "https://dl.google.com/android/cli/latest/linux_x86_64/android";
  await mkdir(path.dirname(cliPath), { recursive: true });
  const temporaryPath = `${cliPath}.download`;
  const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download Google's Android CLI (HTTP ${response.status}).`);
  }
  await pipeline(response.body, createWriteStream(temporaryPath));
  const downloaded = await stat(temporaryPath);
  if (downloaded.size < 10_000_000 || downloaded.size > 250_000_000) {
    await rm(temporaryPath, { force: true });
    throw new Error("The Android CLI download had an unexpected size.");
  }
  await chmod(temporaryPath, 0o755);
  await rm(cliPath, { force: true });
  await import("node:fs/promises").then(({ rename }) => rename(temporaryPath, cliPath));
  return cliPath;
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
      maxBuffer: 6 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    const details = error as Error & { stdout?: string; stderr?: string };
    const output = [details.stdout, details.stderr, details.message]
      .filter(Boolean)
      .join("\n")
      .slice(-12_000);
    throw new Error(output || "The Android build command failed.");
  }
}

async function ensureAndroidToolchain() {
  const cliPath = await ensureAndroidCli();
  const sdkPath = androidHome();
  const env = {
    ...process.env,
    ANDROID_HOME: sdkPath,
    ANDROID_SDK_ROOT: sdkPath,
  };

  await execute("java", ["-version"], { env, timeout: 15_000 });
  const requiredSdkPaths = [
    path.join(sdkPath, "platforms", "android-36"),
    path.join(sdkPath, "build-tools", "36.0.0"),
    path.join(sdkPath, "platform-tools"),
  ];
  const missingPackages = (await Promise.all(requiredSdkPaths.map(pathExists))).some((exists) => !exists);
  if (missingPackages) {
    await execute(
      cliPath,
      ["--no-metrics", `--sdk=${sdkPath}`, "sdk", "install", "platforms/android-36", "build-tools/36.0.0", "platform-tools"],
      { env, timeout: BUILD_TIMEOUT_MS },
    );
  }
  return { cliPath, sdkPath, env };
}

function safeName(name: string) {
  return name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "generated-app";
}

function summarizedFailure(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error);
  const usefulLines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("> Task "))
    .slice(-24);
  return usefulLines.join("\n").slice(-4_000) || "Build failed. Check the Android source and try again.";
}

async function buildOne(jobId: string) {
  const [job] = await db
    .select()
    .from(apkBuildsTable)
    .where(eq(apkBuildsTable.id, jobId))
    .limit(1);
  if (!job || job.status !== "queued") return;

  const projectDir = path.join(BUILD_ROOT, job.id);
  const sourceFiles = job.sourceFiles as BuildSourceFile[];
  await db
    .update(apkBuildsTable)
    .set({ status: "building", progress: "Preparing Android project", updatedAt: new Date() })
    .where(eq(apkBuildsTable.id, job.id));

  try {
    await mkdir(BUILD_ROOT, { recursive: true });
    await mkdir(APK_ROOT, { recursive: true });
    await rm(projectDir, { recursive: true, force: true });
    const { cliPath, sdkPath, env } = await ensureAndroidToolchain();

    await execute(
      cliPath,
      [
        "--no-metrics",
        `--sdk=${sdkPath}`,
        "create",
        `--name=${job.name}`,
        `--application-id=${job.applicationId}`,
        `--namespace=${job.applicationId}`,
        `--output=${projectDir}`,
        "empty-activity",
      ],
      { env, timeout: BUILD_TIMEOUT_MS },
    );

    const sourceRoot = path.join(projectDir, "app", "src", "main", "java");
    await rm(sourceRoot, { recursive: true, force: true });
    for (const file of sourceFiles) {
      const destination = path.resolve(projectDir, file.path);
      if (!destination.startsWith(`${projectDir}${path.sep}`)) {
        throw new Error("A source file resolved outside the generated project.");
      }
      await mkdir(path.dirname(destination), { recursive: true });
      const contents =
        file.encoding === "base64" ? Buffer.from(file.content, "base64") : file.content;
      await writeFile(destination, contents);
    }

    await db
      .update(apkBuildsTable)
      .set({ progress: "Compiling APK", updatedAt: new Date() })
      .where(eq(apkBuildsTable.id, job.id));
    await execute("./gradlew", ["--no-daemon", "--console=plain", "assembleDebug"], {
      cwd: projectDir,
      env: { ...env, ANDROID_HOME: sdkPath, ANDROID_SDK_ROOT: sdkPath },
      timeout: BUILD_TIMEOUT_MS,
    });

    const builtApk = path.join(projectDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    const artifactName = `${job.id}.apk`;
    const artifactPath = path.join(APK_ROOT, artifactName);
    await copyFile(builtApk, artifactPath);
    await db
      .update(apkBuildsTable)
      .set({
        status: "succeeded",
        progress: "APK ready to download",
        errorMessage: null,
        apkPath: artifactName,
        sourceFiles: [],
        updatedAt: new Date(),
      })
      .where(eq(apkBuildsTable.id, job.id));
    logger.info({ buildId: job.id, framework: FRAMEWORK_ID }, "Android APK build succeeded");
  } catch (error) {
    const message = summarizedFailure(error);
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
    logger.warn({ buildId: job.id, error: message }, "Android APK build failed");
  } finally {
    await rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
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
    .set({
      status: "queued",
      progress: "Resuming after server restart",
      updatedAt: new Date(),
    })
    .where(eq(apkBuildsTable.status, "building"));
  void startQueuedBuilds();
}

export function getApkRoot() {
  return APK_ROOT;
}

export async function readBuildOutput(jobId: string, artifactName: string) {
  const safeArtifactName = path.basename(artifactName);
  if (safeArtifactName !== `${jobId}.apk`) return null;
  const filePath = path.join(APK_ROOT, safeArtifactName);
  try {
    await stat(filePath);
    return filePath;
  } catch {
    return null;
  }
}
