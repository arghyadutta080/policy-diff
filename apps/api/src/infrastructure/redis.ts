import { Redis } from "@upstash/redis";
import type { Env } from "../config/env.js";

export function createRedis(env: Env) {
  const client = new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
    automaticDeserialization: false,
    retry: { retries: 1, backoff: () => 250 },
  });

  return {
    async ping() {
      const response = await client.ping();
      if (response !== "PONG") {
        throw new Error("REDIS_UNAVAILABLE");
      }
    },
    client,
  };
}
