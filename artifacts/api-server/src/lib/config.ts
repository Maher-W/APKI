import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";
import type { Request } from "express";
import { resolveDataDir } from "@workspace/db";

export const SERVER_VERSION = "1.1.0";

const isProduction = process.env.NODE_ENV === "production";

/** Tidies a setting value: invisible characters, spaces, and surrounding quotes. */
function tidy(value: string) {
  return value
    .replace(/[​-‍⁠﻿ ]/g, "")
    .trim()
    .replace(/^(['"])(.*)$/, "$2")
    .trim();
}

/** Reads a setting, treating an unfilled ${...} placeholder as empty. */
function setting(name: string) {
  const value = tidy(process.env[name] ?? "");
  return /^${.*}$/.test(value) ? "" : value;
}

function parsePublicBaseUrl() {
  // Coolify sets SERVICE_URL_API from the app's domain, so it works as a fallback.
  const configuredUrl = setting("PUBLIC_BASE_URL") || setting("SERVICE_URL_API");
  if (!configuredUrl) {
    if (isProduction) {
      throw new Error(
        "PUBLIC_BASE_URL is required in production, for example https://gemini.example.com.",
      );
    }
    return null;
  }

  const shown = JSON.stringify(configuredUrl.slice(0, 120));
  let url: URL;
  try {
    // Accept "gemini.example.com" and a trailing slash as well.
    url = new URL((configuredUrl.includes("://") ? configuredUrl : `https://${configuredUrl}`).replace(/\/+$/, ""));
  } catch {
    throw new Error(`PUBLIC_BASE_URL must be a complete HTTPS address such as https://builder.example.com (received ${shown}).`);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(`PUBLIC_BASE_URL must be an HTTPS address without a path (received ${shown}).`);
  }
  return url.origin;
}

function positiveInteger(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive whole number.`);
  }
  return value;
}

function listFromEnv(name: string) {
  return (process.env[name] ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

const serverAccessKey = setting("SERVER_ACCESS_KEY") || null;
if (serverAccessKey && serverAccessKey.length < 16) {
  throw new Error("SERVER_ACCESS_KEY must be at least 16 characters.");
}

const dataDir = resolveDataDir();

export const config = {
  isProduction,
  publicBaseUrl: parsePublicBaseUrl(),
  dataDir,
  buildRoot: path.join(dataDir, "builds"),
  apkRoot: path.join(dataDir, "apks"),
  // Local mode, used by local/apk-builder-mcp.mjs for AI coding tools on this computer:
  // finished APKs are copied here and the tools return the file path instead of
  // pointing to the phone app.
  apkOutputDir: setting("APK_OUTPUT_DIR") ? path.resolve(setting("APK_OUTPUT_DIR")) : null,
  // Without a key, anyone who can reach the server could pair a phone and use the
  // builder, so production refuses new phone connections until a key is set.
  serverAccessKey,
  sessionCreationEnabled: Boolean(serverAccessKey) || !isProduction,
  buildsPerDay: positiveInteger("BUILDS_PER_DAY", 40),
  maxQueuedBuilds: positiveInteger("MAX_QUEUED_BUILDS", 20),
  buildTimeoutMs: positiveInteger("BUILD_TIMEOUT_MINUTES", 15) * 60 * 1000,
  apkRetentionDays: positiveInteger("APK_RETENTION_DAYS", 30),
  gradleDaemon: process.env.GRADLE_DAEMON?.trim().toLowerCase() !== "false",
  askBeforeBuild: process.env.ASK_BEFORE_BUILD?.trim().toLowerCase() === "true",
  oauthRedirectHosts: [
    "google.com",
    "googleusercontent.com",
    "claude.ai",
    "claude.com",
    "anthropic.com",
    "chatgpt.com",
    "openai.com",
    ...listFromEnv("OAUTH_REDIRECT_HOSTS"),
  ],
  oauthAllowAnyRedirect: process.env.OAUTH_ALLOW_ANY_REDIRECT?.trim().toLowerCase() === "true",
};

export function publicBaseUrl(request: Request) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const forwardedHost = request.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.get("host");
  if (!host || !/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host)) {
    throw new Error("The public host could not be determined. Set PUBLIC_BASE_URL.");
  }
  const forwardedProtocol = request.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const protocol = isLocal && (forwardedProtocol ?? request.protocol) === "http" ? "http" : "https";
  return `${protocol}://${host}`;
}

export function mcpUrl(request: Request) {
  return `${publicBaseUrl(request)}/mcp`;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function serverKeyMatches(candidate: unknown) {
  if (!config.serverAccessKey) return !config.isProduction;
  if (typeof candidate !== "string" || !candidate) return false;
  return timingSafeEqual(digest(tidy(candidate)), digest(config.serverAccessKey));
}
