import { readEnv } from "./config/env.js";
import { createDatabase } from "@policydiff/database";
import { createApp } from "./app.js";
import { authRepository } from "./modules/auth/repository.js";
import { authService } from "./modules/auth/service.js";
import { googleVerifier } from "./modules/auth/google.js";
import { documentQueue } from "./modules/files/queue.js";
import { logger } from "./infrastructure/logger.js";

export function bootstrap(mode?: "api" | "worker") {
  const env = readEnv();
  if (mode) env.APP_MODE = mode;
  const db = createDatabase(env.DATABASE_URL);
  const queue = documentQueue(env, db);
  const server =
    env.APP_MODE === "worker"
      ? undefined
      : createApp(
          env,
          db,
          authService(
            authRepository(db),
            googleVerifier(env.GOOGLE_CLIENT_ID),
            env,
          ),
          async () => {
            await Promise.all([db.$queryRaw`SELECT 1`, queue.ping()]);
          },
          queue.dispatch,
        ).listen(env.PORT, () =>
          logger.info({ port: env.PORT, mode: env.APP_MODE }, "API listening"),
        );
  if (!server) logger.info({ mode: env.APP_MODE }, "Worker runtime started");

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(
      () => process.exit(1),
      env.PDF_EXTRACTION_TIMEOUT_MS + 45_000,
    );
    deadline.unref();
    try {
      if (server)
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeIdleConnections();
        });
      await queue.close();
      await db.$disconnect();
      clearTimeout(deadline);
    } catch {
      logger.error({ code: "SHUTDOWN_FAILED" }, "Shutdown failed");
      process.exitCode = 1;
    }
  }
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}
