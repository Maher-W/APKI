/**
 * End-to-end test of local/apk-builder-mcp.mjs, the connector that AI tools (Claude Code,
 * OpenCode, Antigravity, Gemini CLI, Codex) start over stdio. It plays the AI tool:
 * two sessions at once share one builder, a real APK is built and saved to the output
 * folder, and a session keeps working after the other one closes and stops the builder.
 *
 *   pnpm --filter @workspace/scripts run local-test
 *
 * Uses APK_BUILDER_HOME and APK_OUTPUT_DIR when set (as the connector does).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, openSync, readSync, closeSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sampleApp } from "./sample-app";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const launcher = path.join(repo, "local", "apk-builder-mcp.mjs");
let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures += 1;
  return ok;
}
const step = (title: string) => console.log(`\n${title}`);

class Session {
  private child: ChildProcessWithoutNullStreams;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, (message: any) => void>();
  exited: Promise<number | null>;

  constructor(public name: string) {
    this.child = spawn(process.execPath, [launcher], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let newline: number;
      while ((newline = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, newline);
        this.buffer = this.buffer.slice(newline + 1);
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        this.pending.get(message.id)?.(message);
        this.pending.delete(message.id);
      }
    });
    this.child.stderr.on("data", (chunk) => process.stderr.write(`    [${name}] ${chunk}`));
    this.exited = new Promise((resolve) => this.child.on("exit", resolve));
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  notify(method: string) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
  }

  async tool(name: string, args: Record<string, unknown> = {}) {
    const response = await this.request("tools/call", { name, arguments: args });
    return { response, result: response.result?.structuredContent ?? {} };
  }

  close() {
    this.child.stdin.end();
    return this.exited;
  }
}

async function initialize(session: Session) {
  const started = Date.now();
  const init = await session.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "local-test", version: "1" },
  });
  session.notify("notifications/initialized");
  return { init, seconds: (Date.now() - started) / 1000 };
}

async function main() {
  step("1. Start like an AI tool (stdio)");
  const a = new Session("A");
  const { init, seconds } = await initialize(a);
  check(init.result?.serverInfo?.name === "gemini-apk-builder", `initialize answered in ${seconds.toFixed(1)}s`);
  check(/apkFile/.test(init.result?.instructions ?? ""), "instructions say where the APK file is (local mode)");
  const list = await a.request("tools/list");
  const names = (list.result?.tools ?? []).map((tool: { name: string }) => tool.name);
  check(names.includes("submit_android_project") && names.includes("get_build_status"), `tools: ${names.join(", ")}`);

  step("2. A second session at the same time shares the builder");
  const b = new Session("B");
  const second = await initialize(b);
  check(second.init.result?.serverInfo?.name === "gemini-apk-builder", `second session connected in ${second.seconds.toFixed(1)}s`);

  step("3. Real APK build (the first build downloads the Android SDK and can take several minutes)");
  const started = Date.now();
  let { result: build } = await a.tool("submit_android_project", { ...sampleApp, waitSeconds: 55 });
  check(Boolean(build.id), "project accepted");
  while (build.status === "queued" || build.status === "building") {
    console.log(`       ${build.status}: ${build.progress} (${Math.round((Date.now() - started) / 1000)}s)`);
    ({ result: build } = await a.tool("get_build_status", { buildId: build.id, waitSeconds: 55 }));
  }
  if (!check(build.status === "succeeded", `build ${build.status} in ${Math.round((Date.now() - started) / 1000)}s`)) {
    console.log(`       ${String(build.errorMessage ?? "").slice(0, 1500)}`);
  }
  const apkFile = String(build.apkFile ?? "");
  let header = "";
  if (apkFile && existsSync(apkFile)) {
    const fd = openSync(apkFile, "r");
    const bytes = Buffer.alloc(2);
    readSync(fd, bytes, 0, 2, 0);
    closeSync(fd);
    header = bytes.toString("latin1");
  }
  check(header === "PK", `APK saved: ${apkFile || "(none)"}`);
  check(String(build.nextStep ?? "").includes("adb install"), "next step tells how to install it");

  step("4. Closing session A stops the builder; session B starts it again");
  await a.close();
  const { result: builds } = await b.tool("list_builds");
  check(Array.isArray(builds.builds) && builds.builds.some((item: { id: string }) => item.id === build.id), "session B still lists the build");
  await b.close();

  const home = process.env.APK_BUILDER_HOME;
  if (home && existsSync(path.join(home, "server.json"))) {
    check(false, `server.json should be removed after the last session (${readFileSync(path.join(home, "server.json"), "utf8").trim()})`);
  }
  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
