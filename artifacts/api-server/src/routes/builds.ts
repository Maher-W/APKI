import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { apkBuildsTable, db } from "@workspace/db";
import { findSessionFromAuthorization } from "../lib/mcp-auth";
import { summarizeBuild } from "../lib/mcp-protocol";
import { readBuildOutput } from "../lib/native-android-builder";

const router: IRouter = Router();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get("/builds", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const jobs = await db
    .select()
    .from(apkBuildsTable)
    .where(eq(apkBuildsTable.sessionId, session.id))
    .orderBy(desc(apkBuildsTable.createdAt))
    .limit(50);
  response.json(jobs.map(summarizeBuild));
});

async function findOwnedBuild(sessionId: string, buildId: string) {
  if (!UUID_PATTERN.test(buildId)) return null;
  const [job] = await db
    .select()
    .from(apkBuildsTable)
    .where(and(eq(apkBuildsTable.id, buildId), eq(apkBuildsTable.sessionId, sessionId)))
    .limit(1);
  return job ?? null;
}

router.get("/builds/:buildId", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const job = await findOwnedBuild(session.id, request.params.buildId);
  if (!job) {
    response.status(404).json({ error: "Build not found." });
    return;
  }
  response.json(summarizeBuild(job));
});

router.get("/builds/:buildId/apk", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const job = await findOwnedBuild(session.id, request.params.buildId);
  if (!job || job.status !== "succeeded" || !job.apkPath) {
    response.status(404).json({ error: "APK is not available." });
    return;
  }
  const output = await readBuildOutput(job.id, job.apkPath);
  if (!output) {
    response.status(404).json({ error: "APK file is no longer available." });
    return;
  }
  const filename = `${job.applicationId.split(".").pop() || "app"}-${job.id.slice(0, 8)}.apk`;
  response
    .type("application/vnd.android.package-archive")
    .set("Cache-Control", "no-store")
    // The data folder may sit under a dot folder such as ~/.local, which the file
    // sender refuses by default. The file name was checked by readBuildOutput.
    .download(output.filePath, filename, { dotfiles: "allow" });
});

export default router;
