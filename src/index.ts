import cors from "cors";
import express from "express";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { env, isCorsAllowed } from "./config/env";
import { createApiRouter } from "./http/routes";
import { HttpError, errorMiddleware, notFoundMiddleware, requestIdMiddleware } from "./http/errors";
import { syncCodexAuth } from "./utils/codexAuth";

async function main() {
  await mkdir(env.codexHome, { recursive: true });
  await mkdir(env.uploadDir, { recursive: true });
  await mkdir(path.dirname(env.tokenStoreFile), { recursive: true });
  await mkdir(path.dirname(env.sessionStoreFile), { recursive: true });
  await syncCodexAuth({
    codexHome: env.codexHome,
    codexGlobalHome: env.codexGlobalHome
  });

  const app = express();
  app.use(
    cors({
      origin(origin, callback) {
        if (isCorsAllowed(origin)) {
          callback(null, true);
          return;
        }

        callback(
          new HttpError({
            code: "CORS_FORBIDDEN",
            status: 403,
            message: "CORS origin is not allowed."
          }),
          false
        );
      }
    })
  );
  app.use(express.json({ limit: "4mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use(requestIdMiddleware);
  app.use("/v1", createApiRouter());
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  const server = app.listen(env.port, env.host, () => {
    console.log(`Codex CLI gateway listening on http://${env.host}:${env.port}`);
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${env.port} is already in use.`);
      process.exit(1);
    }
    throw error;
  });
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
