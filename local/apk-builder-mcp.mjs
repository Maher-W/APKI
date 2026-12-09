#!/usr/bin/env node
/**
 * APK Builder for AI tools on this computer: Claude Code, OpenCode, Antigravity, Gemini CLI,
 * Codex, or any MCP client that starts local (stdio) servers. No server, domain, or phone needed.
 *
 * The AI tool starts this file and talks MCP over stdin/stdout. It starts the APK Builder on
 * 127.0.0.1 (one per computer, shared by all open sessions), connects with a token kept in the
 * data folder, and forwards every MCP message. Finished APKs are copied to the output folder
 * (Downloads/apk-builder) and the tools return the file path.
 *
 * Set up once with: node local/setup.mjs   (see local/README.md)
 * Optional environment: APK_BUILDER_HOME (data folder), APK_OUTPUT_DIR (APK folder).
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { builderHome, files, outputDir, readJson, REPO, SERVER_DIR, SERVER_ENTRY, writeJson } from "./common.mjs";

const SERVER_NAME = "Gemini APK Builder";
const START_TIMEOUT_MS = 90_000;
const LOCK_STALE_MS = 120_000;

function log(message) {
  process.stderr.write(`[apk-builder] ${message}\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function healthy(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/server-info`, { signal: AbortSignal.timeout(2_000) });
    return response.ok && (await response.json()).name === SERVER_NAME;
  } catch {
    return false;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Only one process may start the server, so two sessions never open the same database. */
async function withLock(task) {
  const lock = files.lock();
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + LOCK_STALE_MS;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (age > LOCK_STALE_MS || Date.now() > deadline) fs.rmSync(lock, { force: true });
      else await sleep(250);
    }
  }
  try {
    return await task();
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

let child = null;

async function startServer() {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(`The APK Builder is not set up yet. Run: node "${path.join(REPO, "local", "setup.mjs")}"`);
  }
  const state = readJson(files.state()) ?? {};
  if (!state.accessKey) {
    state.accessKey = randomBytes(24).toString("base64url");
    writeJson(files.state(), state);
  }
  const config = readJson(files.config()) ?? {};
  const port = await freePort();
  const env = {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: path.join(builderHome(), "data"),
    SERVER_ACCESS_KEY: state.accessKey,
    APK_OUTPUT_DIR: outputDir(),
  };
  for (const name of ["PUBLIC_BASE_URL", "SERVICE_URL_API", "DATABASE_URL"]) delete env[name];
  if (config.javaHome) env.JAVA_HOME = config.javaHome;

  const logFile = files.log();
  if ((fs.statSync(logFile, { throwIfNoEntry: false })?.size ?? 0) > 5 * 1024 * 1024) fs.rmSync(logFile, { force: true });
  const logFd = fs.openSync(logFile, "a");
  child = spawn(process.execPath, ["--enable-source-maps", SERVER_ENTRY], {
    cwd: SERVER_DIR,
    env,
    stdio: ["ignore", logFd, logFd],
    windowsHide: true,
  });
  fs.closeSync(logFd);
  const started = child;
  started.on("exit", (code) => {
    if (child === started) child = null;
    connection = null;
    log(`the builder stopped (exit code ${code})`);
  });

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child !== started) throw new Error(`The APK Builder did not start. See ${logFile}`);
    if (await healthy(port)) {
      writeJson(files.server(), { port, pid: started.pid });
      log(`builder running on 127.0.0.1:${port} (data: ${builderHome()})`);
      return port;
    }
    await sleep(300);
  }
  started.kill();
  throw new Error(`The APK Builder did not answer within ${START_TIMEOUT_MS / 1000} seconds. See ${logFile}`);
}

async function serverPort() {
  const running = readJson(files.server());
  if (running?.port && (await healthy(running.port))) return running.port;
  return withLock(async () => {
    const again = readJson(files.server());
    if (again?.port && (await healthy(again.port))) return again.port;
    return startServer();
  });
}

async function sessionToken(port) {
  const state = readJson(files.state()) ?? {};
  if (state.token) {
    const check = await fetch(`http://127.0.0.1:${port}/api/mcp/v1/${state.token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "ping" }),
    });
    if (check.ok) return state.token;
  }
  const response = await fetch(`http://127.0.0.1:${port}/api/mcp/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverKey: state.accessKey }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status !== 201 || !body.token) {
    throw new Error(`Could not connect to the APK Builder: ${body.error ?? `HTTP ${response.status}`}`);
  }
  writeJson(files.state(), { ...(readJson(files.state()) ?? {}), token: body.token });
  return body.token;
}

let connection = null;
function connect() {
  connection ??= (async () => {
    const port = await serverPort();
    return { port, token: await sessionToken(port) };
  })().catch((error) => {
    connection = null;
    throw error;
  });
  return connection;
}

async function forward(message) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { port, token } = await connect();
      const response = await fetch(`http://127.0.0.1:${port}/api/mcp/v1/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify(message),
      });
      if (response.status === 202) return null;
      if (response.status === 401 && attempt === 1) {
        connection = null;
        continue;
      }
      return await response.json();
    } catch (error) {
      // The builder was stopped (for example by another session closing): start it again once.
      if (attempt === 1 && error instanceof TypeError) {
        connection = null;
        continue;
      }
      throw error;
    }
  }
}

function reply(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleLine(line) {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    reply({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  const isRequest = message && typeof message === "object" && message.id !== undefined && message.id !== null;
  try {
    const answer = await forward(message);
    if (answer && isRequest) reply(answer);
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    if (isRequest) {
      reply({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } });
    }
  }
}

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const owned = child;
  if (!owned) process.exit(0);
  if (readJson(files.server())?.pid === owned.pid) fs.rmSync(files.server(), { force: true });
  owned.once("exit", () => process.exit(0));
  owned.kill();
  setTimeout(() => process.exit(0), 3_000).unref();
}

readline.createInterface({ input: process.stdin }).on("line", (line) => void handleLine(line)).on("close", shutdown);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", () => child?.kill());

// Start the builder right away so the first request does not wait for it.
connect().catch((error) => log(error.message));
