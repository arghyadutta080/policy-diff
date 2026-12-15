import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

export { Prisma };

/**
 * Create a PostgreSQL-backed Prisma client configured for Supabase Supavisor/direct pools.
 * - Avoid startup parameters like `statement_timeout` (rejected by Supavisor transaction mode).
 * - Enable TCP keepAlive and recycle idle connections before pooler/NAT idle timeouts drop them.
 */
export function createDatabase(url: string) {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      max: 10,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      connectionTimeoutMillis: 20_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 20_000,
    }),
    transactionOptions: {
      maxWait: 10_000,
      timeout: 20_000,
    },
  });
}

export type Database = ReturnType<typeof createDatabase>;
