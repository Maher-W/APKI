/**
 * Sends a sample Android app to your phone's Builds list, without Gemini.
 * Useful for testing the phone app when Gemini custom apps are not available.
 *
 *   corepack pnpm --filter @workspace/scripts run send-sample -- "<token URL>"
 *
 * Get the token URL in the phone app: Connect → Advanced → Token URL (copy).
 */
import { sampleApp } from "./sample-app";

const url = process.argv.slice(2).find((value) => /^https?:\/\//.test(value));
if (!url || !/\/api\/mcp\/v1\/[A-Za-z0-9_-]{40,60}$/.test(url)) {
  console.error('Pass the token URL from the phone app (Connect → Advanced), for example:\n  send-sample -- "https://.../api/mcp/v1/<token>"');
  process.exit(1);
}

let requestId = 0;
async function callTool(name: string, args: Record<string, unknown>) {
  requestId += 1;
  const response = await fetch(url!, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method: "tools/call", params: { name, arguments: args } }),
  });
  if (response.status === 401) throw new Error("The token URL was rejected. Copy it again from the phone app.");
  if (!response.ok) throw new Error(`The server answered HTTP ${response.status}.`);
  const body = (await response.json()) as { result?: { structuredContent?: Record<string, any>; isError?: boolean } };
  const result = body.result?.structuredContent ?? {};
  if (body.result?.isError) throw new Error(String(result.error ?? "The server refused the request."));
  return result;
}

async function main() {
  console.log("Sending the sample app to your phone's builds...");
  let build = await callTool("submit_android_project", { ...sampleApp, name: "APK Builder Sample", waitSeconds: 5 });
  const started = Date.now();
  while (build.status === "queued" || build.status === "building") {
    console.log(`  ${build.status}: ${build.progress} (${Math.round((Date.now() - started) / 1000)}s)`);
    build = await callTool("get_build_status", { buildId: build.id, waitSeconds: 25 });
  }
  if (build.status === "succeeded") {
    console.log("\nDone. On the phone, open Builds and tap Install on \"APK Builder Sample\".");
  } else {
    console.log(`\nThe build ${build.status}:\n${build.errorMessage ?? build.progress}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
