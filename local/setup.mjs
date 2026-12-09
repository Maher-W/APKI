#!/usr/bin/env node
/**
 * One-time setup of the APK Builder for AI tools on this computer.
 *
 *   node local/setup.mjs                 install, build, check Java, print how to add it to each tool
 *   node local/setup.mjs --add claude    ...and add it to Claude Code (also: opencode, antigravity,
 *                                        gemini, codex, or all = every tool found on this computer)
 *
 * Needs Node.js 22 or newer and internet access. Java 17 is downloaded if none is found.
 * Safe to run again: it updates the build and keeps the data.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { builderHome, files, isWindows, LAUNCHER, outputDir, readJson, REPO, writeJson } from "./common.mjs";

const NAME = "apk-builder";
const args = process.argv.slice(2);
const option = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] ?? "" : null;
};

function step(text) {
  console.log(`\n==> ${text}`);
}
function fail(text) {
  console.error(`\nERROR: ${text}`);
  process.exit(1);
}

/** Runs a command; on Windows through cmd so .cmd shims (corepack, claude, ...) work. */
function run(command, commandArgs, { cwd = REPO, quiet = false } = {}) {
  const stdio = quiet ? "pipe" : "inherit";
  if (!isWindows) return spawnSync(command, commandArgs, { cwd, stdio, encoding: "utf8" });
  const quote = (value) => (/[\s"&|<>^()]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return spawnSync([command, ...commandArgs].map(quote).join(" "), { cwd, stdio, encoding: "utf8", shell: true });
}
const found = (command) => run(command, ["--version"], { quiet: true }).status === 0;

// 1. Node.js
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 22) fail(`Node.js 22 or newer is needed (this is ${process.version}). Get it from https://nodejs.org`);

// 2. Install and build the server
if (!args.includes("--skip-build")) {
  const packageManager = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")).packageManager;
  const pnpm = found("corepack") ? ["corepack", ["pnpm"]] : ["npx", ["--yes", packageManager]];
  const pnpmRun = (pnpmArgs) => run(pnpm[0], [...pnpm[1], ...pnpmArgs]);
  step("Installing packages (the first time takes a few minutes)");
  process.env.COREPACK_ENABLE_DOWNLOAD_PROMPT = "0";
  if (pnpmRun(["install", "--frozen-lockfile", "--filter", "@workspace/api-server..."]).status !== 0) fail("Installing packages failed (see above).");
  step("Building the APK Builder");
  if (pnpmRun(["--filter", "@workspace/api-server", "run", "build"]).status !== 0) fail("The build failed (see above).");
}

// 3. Java 17 or newer
function javaMajor(javaPath) {
  const result = run(javaPath, ["-version"], { quiet: true });
  const match = `${result.stderr ?? ""}${result.stdout ?? ""}`.match(/version "(\d+)(?:\.(\d+))?/);
  if (!match) return 0;
  return match[1] === "1" ? Number(match[2]) : Number(match[1]);
}
const javaIn = (home) => path.join(home, "bin", isWindows ? "java.exe" : "java");

async function downloadJava() {
  const os = isWindows ? "windows" : process.platform === "darwin" ? "mac" : "linux";
  const arch = process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x64" : null;
  if (!arch) fail(`Install a Java 17 JDK yourself: no automatic download for ${process.arch}.`);
  step("Downloading Java 17 (Eclipse Temurin, about 190 MB)");
  const api = `https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=${arch}&image_type=jdk&os=${os}&vendor=eclipse`;
  const assets = await (await fetch(api)).json();
  const pkg = assets?.[0]?.binary?.package;
  if (!pkg?.link || !pkg?.checksum) fail("Could not find a Java 17 download. Install a Java 17 JDK and run setup again.");
  const archive = path.join(builderHome(), pkg.name);
  fs.mkdirSync(builderHome(), { recursive: true });
  const response = await fetch(pkg.link);
  if (!response.ok) fail(`The Java download failed (HTTP ${response.status}).`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== pkg.checksum.toLowerCase()) fail("The Java download is corrupted (checksum mismatch). Run setup again.");
  fs.writeFileSync(archive, data);
  const target = path.join(builderHome(), "jdk");
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  // tar unpacks .tar.gz everywhere, and Windows' own tar.exe (Windows 10 and later) unpacks .zip.
  // Name it in full on Windows: a GNU tar from Git Bash cannot read .zip files or C:\ paths.
  const tar = isWindows ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  if (run(tar, ["-xf", archive, "-C", target], { quiet: true }).status !== 0) fail(`Could not unpack ${archive}.`);
  fs.rmSync(archive, { force: true });
  const top = fs.readdirSync(target).map((entry) => path.join(target, entry));
  const home = [...top, ...top.map((dir) => path.join(dir, "Contents", "Home"))].find((dir) => fs.existsSync(javaIn(dir)));
  if (!home) fail("The Java download did not contain bin/java.");
  return home;
}

step("Checking Java");
const config = readJson(files.config()) ?? {};
let javaHome = null;
if (!args.includes("--download-java")) {
  for (const candidate of [config.javaHome, process.env.JAVA_HOME].filter(Boolean)) {
    if (fs.existsSync(javaIn(candidate)) && javaMajor(javaIn(candidate)) >= 17) {
      javaHome = candidate;
      break;
    }
  }
}
if (!javaHome && !args.includes("--download-java") && javaMajor("java") >= 17) {
  console.log("Using the java command on PATH.");
} else if (!javaHome) {
  javaHome = await downloadJava();
}
if (javaHome) console.log(`Java: ${javaHome}`);
writeJson(files.config(), { ...config, javaHome });

if (process.platform === "linux" && process.arch !== "x64" && !fs.existsSync("/opt/aapt2/aapt2") && !process.env.AAPT2_PATH) {
  console.log(
    "\nNote: Google's aapt2 build tool runs only on x86_64 Linux. On this ARM computer, install the emulated aapt2 first:\n" +
      "see the 'ARM64 servers only' step in deploy/self-host/README.md.",
  );
}

// 4. Add it to AI tools
const tools = {
  claude: { label: "Claude Code", cli: "claude", add: ["mcp", "add", "--scope", "user", NAME, "--", "node", LAUNCHER], remove: ["mcp", "remove", "--scope", "user", NAME] },
  opencode: { label: "OpenCode", cli: "opencode", add: ["mcp", "add", NAME, "--global", "--", "node", LAUNCHER] },
  antigravity: { label: "Antigravity (agy)", cli: "agy", add: ["mcp", "add", NAME, "--", "node", LAUNCHER] },
  gemini: { label: "Gemini CLI", cli: "gemini", add: ["mcp", "add", "--scope", "user", NAME, "node", LAUNCHER], remove: ["mcp", "remove", "--scope", "user", NAME] },
  codex: { label: "Codex", cli: "codex", add: ["mcp", "add", NAME, "--", "node", LAUNCHER], remove: ["mcp", "remove", NAME] },
};
const show = (tool) => [tool.cli, ...tool.add].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ");

const requested = (option("--add") ?? "").toLowerCase().replace("agy", "antigravity").split(",").filter(Boolean);
const chosen = requested.includes("all") ? Object.keys(tools).filter((key) => found(tools[key].cli)) : requested;
for (const key of chosen) {
  const tool = tools[key];
  if (!tool) fail(`Unknown tool "${key}". Use one of: ${Object.keys(tools).join(", ")}, all.`);
  step(`Adding the APK Builder to ${tool.label}`);
  if (!found(tool.cli)) {
    console.log(`The ${tool.cli} command was not found. Install ${tool.label}, then run:\n  ${show(tool)}`);
    continue;
  }
  if (tool.remove) run(tool.cli, tool.remove, { quiet: true });
  const result = run(tool.cli, tool.add);
  console.log(result.status === 0 ? `Added to ${tool.label}.` : `That did not work. Run it yourself:\n  ${show(tool)}`);
}

console.log(`
APK Builder is set up.
  Data folder:    ${builderHome()}
  APKs are saved: ${outputDir()}
${chosen.length ? "" : `
Add it to your AI tool with one of these commands (or run setup again with --add <tool>):
${Object.values(tools).map((tool) => `  ${tool.label.padEnd(18)} ${show(tool)}`).join("\n")}
`}
Then restart the tool and ask it, for example: "Build me an Android app with a tip calculator."
The first build downloads the Android SDK (about 1.5 GB) and takes 5-10 minutes; later builds take about a minute.`);
