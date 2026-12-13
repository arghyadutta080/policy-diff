import { readEnv } from "./config/env.js";
import { createDatabase } from "@policydiff/database";
import { createApp } from "./app.js";
import { authRepository } from "./modules/auth/repository.js";
import { authService } from "./modules/auth/service.js";
import { googleVerifier } from "./modules/auth/google.js";
import { createRedis } from "./infrastructure/redis.js";
import { logger } from "./infrastructure/logger.js";

const env = readEnv();
const db = createDatabase(env.DATABASE_URL);
const redis = createRedis(env);

const app = createApp(
  env,
  db,
  authService(
    authRepository(db),
    googleVerifier(env.GOOGLE_CLIENT_ID),
    env,
  ),
  async () => {
    await Promise.all([db.$queryRaw`SELECT 1`, redis.ping()]);
  },
);

const server = app.listen(env.PORT, () =>
  logger.info({ port: env.PORT }, "API listening"),
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "Shutting down");
  const deadline = setTimeout(() => process.exit(1), 20_000);
  deadline.unref();
  try {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeIdleConnections();
    });
    await db.$disconnect();
    clearTimeout(deadline);
    process.exitCode = 0;
  } catch {
    logger.error({ code: "SHUTDOWN_FAILED" }, "Shutdown failed");
    process.exitCode = 1;
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
