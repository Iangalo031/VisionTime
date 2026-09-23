import { Pool } from "pg";

type PostgresPool = InstanceType<typeof Pool>;

const migrationMode = process.env.BETTER_AUTH_MIGRATION === "true";
const connectionString = migrationMode
  ? process.env.DATABASE_URL_UNPOOLED
  : process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    migrationMode
      ? "DATABASE_URL_UNPOOLED is required for database migrations."
      : "DATABASE_URL is required for database access.",
  );
}

const globalForPostgres = globalThis as unknown as {
  visionTimePostgresPool?: PostgresPool;
};

export const pool =
  globalForPostgres.visionTimePostgresPool ??
  new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });

if (process.env.NODE_ENV !== "production") {
  globalForPostgres.visionTimePostgresPool = pool;
}
