import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { apkBuildsTable, db } from "@workspace/db";
import { findSessionFromAuthorization } from "../lib/mcp-auth";
import { readBuildOutput } from "../lib/native-android-builder";

const router: IRouter = Router();

function summarizeBuild(job: typeof apkBuildsTable.$inferSelect) {
  return {
    id: job.id,
    name: job.name,
    applicationId: job.applicationId,
    framework: job.framework,
    status: job.status,
    progress: job.progress,
    errorMessage: job.errorMessage,
    fileCount: job.fileCount,
    apkAvailable: job.status === "succeeded" && Boolean(job.apkPath),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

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

router.get("/builds/:buildId", async (request, response) => {
  const session = await findSessionFromAuthorization(request);
  if (!session) {
    response.status(401).json({ error: "Invalid or missing connection token." });
    return;
  }
  const [job] = await db
    .select()
    .from(apkBuildsTable)
    .where(and(eq(apkBuildsTable.id, request.params.buildId), eq(apkBuildsTable.sessionId, session.id)))
    .limit(1);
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
  const [job] = await db
    .select()
    .from(apkBuildsTable)
    .where(and(eq(apkBuildsTable.id, request.params.buildId), eq(apkBuildsTable.sessionId, session.id)))
    .limit(1);
  if (!job || job.status !== "succeeded" || !job.apkPath) {
    response.status(404).json({ error: "APK is not available." });
    return;
  }
  const filePath = await readBuildOutput(job.id, job.apkPath);
  if (!filePath) {
    response.status(404).json({ error: "APK file is no longer available." });
    return;
  }
  const filename = `${job.name.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64) || "app"}.apk`;
  response.type("application/vnd.android.package-archive").download(filePath, filename);
});

export default router;
