// Shared by local/setup.mjs and local/apk-builder-mcp.mjs. Node built-ins only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SERVER_DIR = path.join(REPO, "artifacts", "api-server");
export const SERVER_ENTRY = path.join(SERVER_DIR, "dist", "index.mjs");
export const LAUNCHER = path.join(REPO, "local", "apk-builder-mcp.mjs");
export const isWindows = process.platform === "win32";

/** Data folder: the database, Android SDK, Gradle caches, and signing key (about 3 GB after the first build). */
export function builderHome() {
  if (process.env.APK_BUILDER_HOME?.trim()) return path.resolve(process.env.APK_BUILDER_HOME.trim());
  if (isWindows) return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "ApkBuilder");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "ApkBuilder");
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "apk-builder");
}

/** Where finished APKs are copied: Downloads/apk-builder when a Downloads folder exists. */
export function outputDir() {
  if (process.env.APK_OUTPUT_DIR?.trim()) return path.resolve(process.env.APK_OUTPUT_DIR.trim());
  const downloads = path.join(os.homedir(), "Downloads");
  return fs.existsSync(downloads) ? path.join(downloads, "apk-builder") : path.join(builderHome(), "apks-out");
}

export const files = {
  config: () => path.join(builderHome(), "config.json"),
  state: () => path.join(builderHome(), "state.json"),
  server: () => path.join(builderHome(), "server.json"),
  lock: () => path.join(builderHome(), "server.lock"),
  log: () => path.join(builderHome(), "server.log"),
};

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}
