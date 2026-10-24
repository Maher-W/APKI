import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import pinoHttp from "pino-http";
import router from "./routes";
import { rootMcpRouter } from "./routes/mcp";
import oauthRouter from "./routes/oauth";
import { logger } from "./lib/logger";

const app: Express = express();
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 1));
app.disable("x-powered-by");

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        const safeUrl = req.url
          ?.split("?")[0]
          ?.replace(/(\/mcp\/v1\/)[A-Za-z0-9_-]+/g, "$1[redacted]");
        return {
          id: req.id,
          method: req.method,
          url: safeUrl,
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// AI apps call these from their servers or browsers with bearer tokens, never cookies.
app.use(
  ["/mcp", "/.well-known", "/oauth/token", "/oauth/register", "/oauth/revoke"],
  cors({
    origin: "*",
    exposedHeaders: ["WWW-Authenticate", "Mcp-Session-Id"],
    maxAge: 600,
  }),
);
app.use(express.json({ limit: "8mb" }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));

app.use("/api", router);
app.use(oauthRouter);
app.use(rootMcpRouter);

app.get("/", (_request, response) => {
  response
    .type("text/plain")
    .send("Gemini APK Builder server is running.\nMCP endpoint: /mcp\nHealth check: /api/healthz\n");
});

app.use((_request: Request, response: Response) => {
  response.status(404).json({ error: "Not found." });
});

app.use((error: Error & { status?: number; type?: string }, request: Request, response: Response, _next: NextFunction) => {
  const status = error.status && error.status >= 400 && error.status < 600 ? error.status : 500;
  if (error.type === "entity.parse.failed" && request.path.includes("/mcp")) {
    response.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } });
    return;
  }
  if (status >= 500) logger.error({ err: error }, "Unhandled request error");
  response
    .status(status)
    .json({ error: status === 413 ? "The request is too large." : status >= 500 ? "Internal server error." : "Bad request." });
});

export default app;
