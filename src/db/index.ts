import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_IDLE_ERROR_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "57P01", // admin_shutdown (e.g., Cloud SQL scale-to-zero)
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
]);

function isTransientIdleDisconnect(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { code?: unknown; message?: unknown };
  if (
    typeof record.code === "string" &&
    TRANSIENT_IDLE_ERROR_CODES.has(record.code)
  ) {
    return true;
  }
  const message = typeof record.message === "string" ? record.message : "";
  return /connection terminated unexpectedly|server closed the connection unexpectedly|terminating connection due to administrator command/i.test(
    message,
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 20000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });

    global._postgresPool.on("error", (err) => {
      // pg.Pool automatically removes broken idle clients and opens fresh ones
      // on the next query. Treat Cloud SQL scale-to-zero / idle disconnects cleanly.
      if (isTransientIdleDisconnect(err)) {
        return;
      }
      console.warn(
        "[db] Idle SQL pool client error:",
        err instanceof Error ? err.message : String(err),
      );
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });
