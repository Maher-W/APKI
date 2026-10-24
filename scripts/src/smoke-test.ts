/**
 * End-to-end check of a running APK Builder server, following the same steps
 * Gemini takes: OAuth discovery, client registration, pairing-code approval,
 * token exchange, MCP tool calls, a real APK build, and the phone download.
 *
 *   pnpm --filter @workspace/scripts run smoke -- --server https://gemini.example.com --key <SERVER_ACCESS_KEY>
 *
 * Options: --full also checks that compiler errors come back readable,
 *          --keep leaves the test phone connection in place,
 *          --apk <file> saves the built APK.
 */
import { createHash, randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

const args = process.argv.slice(2);
function option(name: string) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const server = (option("server") ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
const serverKey = option("key") ?? process.env.SERVER_ACCESS_KEY ?? "";
const full = args.includes("--full");
const keep = args.includes("--keep");
const apkOutput = option("apk");
const REDIRECT_URI = "https://gemini.google.com/oauth-redirect";

let failures = 0;
function pass(message: string) {
  console.log(`  ok   ${message}`);
}
function fail(message: string) {
  failures += 1;
  console.log(`  FAIL ${message}`);
}
function check(condition: unknown, message: string) {
  if (condition) pass(message);
  else fail(message);
  return Boolean(condition);
}
function step(title: string) {
  console.log(`\n${title}`);
}

// Metadata advertises the public URL; when testing a local server, send those requests locally.
let publicOrigin = server;
function local(url: string) {
  return url.startsWith(publicOrigin) ? `${server}${url.slice(publicOrigin.length)}` : url;
}

async function json(response: Response) {
  const text = await response.text();
  try {
    return JSON.parse(text) as Record<string, any>;
  } catch {
    return { raw: text.slice(0, 300) } as Record<string, any>;
  }
}

let rpcId = 0;
async function mcp(url: string, accessToken: string, method: string, params: Record<string, unknown> = {}) {
  rpcId += 1;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${accessToken}`,
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }),
  });
  return { status: response.status, body: await json(response) };
}

async function callTool(url: string, token: string, name: string, toolArgs: Record<string, unknown>) {
  const { body } = await mcp(url, token, "tools/call", { name, arguments: toolArgs });
  return { result: body.result?.structuredContent as Record<string, any> | undefined, isError: Boolean(body.result?.isError), body };
}

const sampleApp = {
  name: "Smoke Test App",
  applicationId: "com.apkbuilder.smoketest",
  permissions: ["VIBRATE"],
  files: [
    {
      path: "app/src/main/java/com/apkbuilder/smoketest/MainActivity.kt",
      content: `package com.apkbuilder.smoketest

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Celebration
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class Snapshot(val count: Int)

class CounterViewModel : ViewModel() {
    var count by mutableIntStateOf(0)
        private set
    fun increment() { count++ }
    fun asJson(): String = Json.encodeToString(Snapshot.serializer(), Snapshot(count))
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                val navController = rememberNavController()
                NavHost(navController, startDestination = "home") {
                    composable("home") { HomeScreen(onDone = { navController.navigate("done") }) }
                    composable("done") { Text("Done", modifier = Modifier.padding(32.dp)) }
                }
            }
        }
    }
}

@Composable
fun HomeScreen(onDone: () -> Unit, model: CounterViewModel = viewModel()) {
    Scaffold(floatingActionButton = {
        FloatingActionButton(onClick = model::increment) { Icon(Icons.Filled.Add, contentDescription = "Add") }
    }) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Icon(Icons.Filled.Celebration, contentDescription = null)
            Text(stringResource(R.string.greeting), style = MaterialTheme.typography.headlineSmall)
            Text(model.asJson())
            Button(onClick = onDone) { Text("Finish") }
        }
    }
}
`,
    },
    {
      path: "app/src/main/res/values/strings.xml",
      content: `<resources>\n    <string name="greeting">Built by APK Builder</string>\n</resources>\n`,
    },
    {
      path: "app/src/main/assets/hello.txt",
      content: Buffer.from("hello from assets\n").toString("base64"),
      encoding: "base64",
    },
  ],
};

const brokenApp = {
  name: "Broken App",
  applicationId: "com.apkbuilder.broken",
  files: [
    {
      path: "app/src/main/java/com/apkbuilder/broken/MainActivity.kt",
      content: `package com.apkbuilder.broken

import android.os.Bundle
import androidx.activity.ComponentActivity

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val total: Int = "not a number"
        missingFunction(total)
    }
}
`,
    },
  ],
};

async function waitForBuild(url: string, token: string, first: Record<string, any>) {
  let build = first;
  const started = Date.now();
  while ((build.status === "queued" || build.status === "building") && Date.now() - started < 20 * 60 * 1000) {
    process.stdout.write(`       ${build.status}: ${build.progress} (${Math.round((Date.now() - started) / 1000)}s)\n`);
    const { result } = await callTool(url, token, "get_build_status", { buildId: build.id, waitSeconds: 25 });
    if (!result) break;
    build = result;
  }
  return build;
}

async function main() {
  console.log(`APK Builder smoke test against ${server}`);

  step("1. Server");
  const health = await fetch(`${server}/api/healthz`)
    .then(json)
    .catch((): Record<string, any> => ({}));
  if (!check(health.status === "ok", "GET /api/healthz returns ok")) {
    console.log("\nThe server is not reachable. Check that it is running and the address is right.");
    process.exit(1);
  }
  const info = await fetch(`${server}/api/server-info`).then(json);
  check(typeof info.mcpUrl === "string", `server-info reports MCP URL ${info.mcpUrl}`);
  publicOrigin = new URL(info.mcpUrl).origin;
  check(info.acceptsNewConnections === true, "server accepts new phone connections (SERVER_ACCESS_KEY is set)");

  step("2. Phone connection");
  const wrongKey = await fetch(`${server}/api/mcp/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverKey: "wrong-key-wrong-key" }),
  });
  check(wrongKey.status === 403, "a wrong server access key is rejected");
  const sessionResponse = await fetch(`${server}/api/mcp/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverKey }),
  });
  const session = await json(sessionResponse);
  if (!check(sessionResponse.status === 201 && session.token, "phone connection created with the access key")) {
    console.log(`       ${JSON.stringify(session)}`);
    process.exit(1);
  }
  const phoneHeaders = { Authorization: `Bearer ${session.token}` };

  try {
    step("3. OAuth discovery (what Gemini does first)");
    const mcpUrl = local(session.mcpUrl);
    const unauthenticated = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    const challenge = unauthenticated.headers.get("www-authenticate") ?? "";
    check(unauthenticated.status === 401, "POST /mcp without a token returns 401");
    const metadataUrl = challenge.match(/resource_metadata="([^"]+)"/)?.[1];
    check(metadataUrl?.endsWith("/.well-known/oauth-protected-resource/mcp"), "WWW-Authenticate points to path-aware resource metadata");
    const resource = await fetch(local(metadataUrl ?? `${server}/.well-known/oauth-protected-resource/mcp`)).then(json);
    check(resource.resource === session.mcpUrl, "resource metadata names the MCP URL");
    const issuer = resource.authorization_servers?.[0];
    const authServer = await fetch(local(`${issuer}/.well-known/oauth-authorization-server`)).then(json);
    check(authServer.issuer === issuer && authServer.registration_endpoint, "authorization server metadata has a registration endpoint");
    check(authServer.code_challenge_methods_supported?.includes("S256"), "PKCE S256 is supported");

    step("4. Dynamic client registration");
    const badRedirect = await fetch(local(authServer.registration_endpoint), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["https://evil.example/callback"], client_name: "Evil" }),
    });
    check(badRedirect.status === 400, "an unknown redirect host is rejected");
    const registration = await fetch(local(authServer.registration_endpoint), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: [REDIRECT_URI],
        client_name: "Smoke test (Gemini-like)",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    });
    const client = await json(registration);
    check(registration.status === 201 && client.client_id && client.client_secret, "client registered with a secret");
    const basicAuth = `Basic ${Buffer.from(`${encodeURIComponent(client.client_id)}:${encodeURIComponent(client.client_secret)}`).toString("base64")}`;

    step("5. Approval page with a pairing code");
    const verifier = randomBytes(32).toString("base64url");
    const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(8).toString("hex");
    const authorize = new URL(local(authServer.authorization_endpoint));
    for (const [key, value] of Object.entries({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: REDIRECT_URI,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state,
      scope: "mcp",
      resource: session.mcpUrl,
    })) {
      authorize.searchParams.set(key, value);
    }
    const page = await fetch(authorize);
    const pageHtml = await page.text();
    check(page.status === 200 && pageHtml.includes('name="pairing_code"'), "approval page asks for the pairing code");
    const pairing = await fetch(`${server}/api/mcp/pairing-code`, { method: "POST", headers: phoneHeaders }).then(json);
    check(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(pairing.code ?? ""), `phone got pairing code ${pairing.code}`);

    const form = (code: string) =>
      new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: REDIRECT_URI,
        state,
        code_challenge: codeChallenge,
        scope: "mcp",
        resource: session.mcpUrl,
        pairing_code: code,
        action: "approve",
      });
    const wrong = await fetch(local(authServer.authorization_endpoint), { method: "POST", body: form("AAAA-AAAA"), redirect: "manual" });
    check(wrong.status === 400, "a wrong pairing code is refused");
    const approved = await fetch(local(authServer.authorization_endpoint), {
      method: "POST",
      body: form(pairing.code.toLowerCase()),
      redirect: "manual",
    });
    const location = new URL(approved.headers.get("location") ?? "about:blank");
    check(approved.status === 302 && location.origin + location.pathname === REDIRECT_URI, "approval redirects back to Gemini");
    check(location.searchParams.get("state") === state, "state is returned unchanged");
    const authCode = location.searchParams.get("code") ?? "";
    const reused = await fetch(local(authServer.authorization_endpoint), { method: "POST", body: form(pairing.code), redirect: "manual" });
    check(reused.status === 400, "a pairing code works only once");

    step("6. Token exchange");
    const tokenBody = (extra: Record<string, string>) => new URLSearchParams({ redirect_uri: REDIRECT_URI, ...extra });
    const badVerifier = await fetch(local(authServer.token_endpoint), {
      method: "POST",
      headers: { Authorization: basicAuth },
      body: tokenBody({ grant_type: "authorization_code", code: authCode, code_verifier: randomBytes(32).toString("base64url") }),
    });
    check(badVerifier.status === 400, "a wrong PKCE verifier is refused (and burns the code)");

    // The failed attempt consumed the code, so approve again for a fresh one.
    const pairing2 = await fetch(`${server}/api/mcp/pairing-code`, { method: "POST", headers: phoneHeaders }).then(json);
    const approved2 = await fetch(local(authServer.authorization_endpoint), { method: "POST", body: form(pairing2.code), redirect: "manual" });
    const authCode2 = new URL(approved2.headers.get("location") ?? "about:blank").searchParams.get("code") ?? "";
    const tokenResponse = await fetch(local(authServer.token_endpoint), {
      method: "POST",
      headers: { Authorization: basicAuth },
      body: tokenBody({ grant_type: "authorization_code", code: authCode2, code_verifier: verifier }),
    });
    const tokens = await json(tokenResponse);
    check(tokenResponse.status === 200 && tokens.access_token && tokens.refresh_token, "access and refresh tokens issued");
    const refreshed = await fetch(local(authServer.token_endpoint), {
      method: "POST",
      headers: { Authorization: basicAuth },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
    }).then(json);
    check(refreshed.access_token && refreshed.access_token !== tokens.access_token, "refresh token returns a new access token");
    const oldToken = await mcp(mcpUrl, tokens.access_token, "ping");
    check(oldToken.status === 401, "the replaced access token stops working");
    const accessToken = refreshed.access_token as string;

    step("7. MCP protocol");
    const init = await mcp(mcpUrl, accessToken, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "smoke-test", version: "1" },
    });
    check(init.body.result?.protocolVersion === "2025-06-18", "initialize negotiates protocol 2025-06-18");
    const notification = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    check(notification.status === 202, "notifications are accepted with 202");
    const get = await fetch(mcpUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
    check(get.status === 405, "GET /mcp returns 405 (no event stream)");
    const tools = await mcp(mcpUrl, accessToken, "tools/list");
    const toolNames = (tools.body.result?.tools ?? []).map((tool: { name: string }) => tool.name);
    check(
      ["get_android_build_guide", "submit_android_project", "get_build_status", "list_builds"].every((name) => toolNames.includes(name)),
      `tools/list returns ${toolNames.join(", ")}`,
    );
    const connections = await fetch(`${server}/api/mcp/connections`, { headers: phoneHeaders }).then(json);
    check(Array.isArray(connections) && connections.some((entry: any) => entry.clientName === "Smoke test (Gemini-like)"), "phone app lists the connected AI app");

    step("8. Input validation");
    const manifest = await callTool(mcpUrl, accessToken, "submit_android_project", {
      ...sampleApp,
      files: [...sampleApp.files, { path: "app/src/main/AndroidManifest.xml", content: "<manifest/>" }],
    });
    check(manifest.isError && /supplied by the builder/.test(manifest.result?.error ?? ""), "AndroidManifest.xml uploads are refused");
    const traversal = await callTool(mcpUrl, accessToken, "submit_android_project", {
      ...sampleApp,
      files: [...sampleApp.files, { path: "app/src/main/assets/../../../../evil.txt", content: "x" }],
    });
    check(traversal.isError, "path traversal is refused");
    const gradle = await callTool(mcpUrl, accessToken, "submit_android_project", {
      ...sampleApp,
      files: [...sampleApp.files, { path: "app/build.gradle.kts", content: "" }],
    });
    check(gradle.isError, "Gradle file uploads are refused");

    step("9. Real APK build (the first build downloads the Android SDK and can take several minutes)");
    const submitted = await callTool(mcpUrl, accessToken, "submit_android_project", { ...sampleApp, waitSeconds: 5 });
    if (!check(submitted.result?.id && !submitted.isError, "project accepted")) {
      console.log(`       ${JSON.stringify(submitted.body).slice(0, 500)}`);
    } else {
      const started = Date.now();
      const build = await waitForBuild(mcpUrl, accessToken, submitted.result!);
      const seconds = Math.round((Date.now() - started) / 1000);
      if (!check(build.status === "succeeded" && build.apkAvailable, `build succeeded in ${seconds}s`)) {
        console.log(`       ${build.status}: ${build.errorMessage ?? build.progress}`);
      } else {
        const download = await fetch(`${server}/api/builds/${build.id}/apk`, { headers: phoneHeaders });
        const apk = Buffer.from(await download.arrayBuffer());
        check(download.status === 200 && apk.subarray(0, 2).toString() === "PK" && apk.length > 100_000, `phone download returns an APK (${(apk.length / 1024 / 1024).toFixed(1)} MB)`);
        if (apkOutput) {
          await writeFile(apkOutput, apk);
          console.log(`       saved to ${apkOutput}`);
        }
        const otherPhone = await fetch(`${server}/api/builds/${build.id}/apk`, { headers: { Authorization: "Bearer " + "x".repeat(43) } });
        check(otherPhone.status === 401, "another token cannot download the APK");
      }
    }

    if (full) {
      step("10. Compiler errors are returned to the AI");
      const broken = await callTool(mcpUrl, accessToken, "submit_android_project", { ...brokenApp, waitSeconds: 5 });
      const result = broken.result ? await waitForBuild(mcpUrl, accessToken, broken.result) : {};
      check(result.status === "failed", "broken project fails");
      const message: string = result.errorMessage ?? "";
      check(/MainActivity\.kt/.test(message) && /(type mismatch|Unresolved reference|initializer type mismatch)/i.test(message), "errorMessage names the file and the Kotlin errors");
      check(!/file:\/|[A-Za-z]:[\\/]|\/home\/|\/opt\/|\/var\//.test(message), "errorMessage hides server paths");
      console.log(message.split("\n").slice(0, 6).map((line) => `       | ${line}`).join("\n"));
    }
  } finally {
    if (!keep) {
      const removed = await fetch(`${server}/api/mcp/session`, { method: "DELETE", headers: phoneHeaders });
      console.log(`\nTest phone connection ${removed.status === 204 ? "removed" : `not removed (HTTP ${removed.status})`}.`);
    }
  }

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
