// Must stay the first import: it fills process.env before any module reads it.
import "./load-env";
import { databaseDescription, prepareDatabase } from "@workspace/db";
import app from "./app";
import { config, SERVER_VERSION } from "./lib/config";
import { logger } from "./lib/logger";
import { cleanupBuildFiles, resumeInterruptedBuilds } from "./lib/native-android-builder";

const rawPort = process.env["PORT"];
const host = process.env["HOST"]?.trim();

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

await prepareDatabase();

if (config.isProduction && !config.serverAccessKey) {
  logger.warn("SERVER_ACCESS_KEY is not set: new phone connections are disabled until it is configured.");
}

const onListening = () => {
  logger.info(
    { port, version: SERVER_VERSION, database: databaseDescription, publicBaseUrl: config.publicBaseUrl, dataDir: config.dataDir },
    "Server listening",
  );
  void resumeInterruptedBuilds().catch((error) => {
    logger.error({ err: error }, "Could not resume queued APK builds");
  });
  const cleanup = () =>
    cleanupBuildFiles().catch((error) => logger.warn({ err: error }, "Build file cleanup failed"));
  void cleanup();
  setInterval(cleanup, 6 * 60 * 60 * 1000).unref();
};

const server = host
  ? app.listen(port, host, onListening)
  : app.listen(port, onListening);
server.on("error", (err) => {
  logger.error({ err }, "Error listening on port");
  process.exit(1);
});
