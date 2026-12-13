import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

export { Prisma };

/**
 * Create a PostgreSQL-backed Prisma client configured for Supabase Supavisor/direct pools.
 * Note: avoid Postgres startup parameters such as `statement_timeout` because Supavisor
 * transaction mode (`pgbouncer=true`) rejects them on connect; use `query_timeout` instead.
 */
export function createDatabase(url: string) {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      max: 5,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 30000,
      query_timeout: 15000,
    }),
  });
}

export type Database = ReturnType<typeof createDatabase>;
