import app from "./app";
import { logger } from "./lib/logger";
import { resumeInterruptedBuilds } from "./lib/native-android-builder";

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

const onListening = () => {
  logger.info({ port }, "Server listening");
  void resumeInterruptedBuilds().catch((error) => {
    logger.error({ err: error }, "Could not resume queued APK builds");
  });
};

const server = host
  ? app.listen(port, host, onListening)
  : app.listen(port, onListening);
server.on("error", (err) => {
  logger.error({ err }, "Error listening on port");
  process.exit(1);
});
