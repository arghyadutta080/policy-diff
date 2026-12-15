import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import type { Database } from "@policydiff/database";
import type { Env } from "./config/env.js";
import { logger } from "./infrastructure/logger.js";
import { HttpError } from "./lib/http-error.js";
import { csrfGuard } from "./middleware/csrf.js";
import { errorHandler } from "./middleware/error-handler.js";
import type { AuthService } from "./modules/auth/service.js";
import { authRoutes } from "./modules/auth/routes.js";
import { workspaceRoutes } from "./modules/workspaces/routes.js";
import { filesService } from "./modules/files/service.js";
import { filesRoutes, jobRoutes } from "./modules/files/routes.js";
import { policyIndexRoutes } from "./modules/policy-index/routes.js";
import { policyIndexService } from "./modules/policy-index/service.js";

export function createApp(
  env: Env,
  db: Database,
  auth: AuthService,
  ready: () => Promise<void>,
  dispatch: () => void,
) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use((req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader("X-Request-ID", res.locals.requestId);
    res.setHeader("Cache-Control", "no-store");
    const start = Date.now();
    res.on("finish", () =>
      logger.info(
        {
          requestId: res.locals.requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
        },
        "request",
      ),
    );
    next();
  });

  app.use(helmet());
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "X-PolicyDiff-Request", "X-PolicyDiff-Expected-User"],
    }),
  );
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());
  app.use(csrfGuard(env));

  app.get("/health/live", (_req, res) => res.json({ status: "alive" }));
  app.get("/health/ready", async (_req, res) => {
    try {
      await ready();
      res.json({ status: "ready" });
    } catch {
      throw new HttpError(
        503,
        "NOT_READY",
        "Required infrastructure is unavailable.",
      );
    }
  });

  const filesSvc = filesService(auth.repo, db, env, dispatch);
  app.use("/api/auth", authRoutes(auth, env));
  app.use("/api/workspaces", workspaceRoutes(auth));
  app.use("/api/files", filesRoutes(auth, filesSvc));
  app.use("/api/jobs", jobRoutes(auth, filesSvc));
  app.use("/api/policy-index", policyIndexRoutes(auth, policyIndexService(auth.repo, db, env, dispatch)));

  app.use((_req, _res, next) =>
    next(new HttpError(404, "NOT_FOUND", "Route not found.")),
  );
  app.use(errorHandler);

  return app;
}
