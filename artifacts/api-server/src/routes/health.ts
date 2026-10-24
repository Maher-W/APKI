import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { FRAMEWORK_ID } from "../lib/android-project";
import { config, mcpUrl, SERVER_VERSION } from "../lib/config";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

// Public details the phone app uses to confirm it is talking to this server.
router.get("/server-info", (req, res) => {
  res.json({
    name: "Gemini APK Builder",
    version: SERVER_VERSION,
    mcpUrl: mcpUrl(req),
    requiresServerKey: Boolean(config.serverAccessKey),
    acceptsNewConnections: config.sessionCreationEnabled,
    supportedFrameworks: [FRAMEWORK_ID],
  });
});

export default router;
