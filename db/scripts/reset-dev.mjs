// DEV ONLY: drops and recreates the public schema, then re-applies migrations.
// WORM triggers block DELETE/TRUNCATE on audit_record by design, so a reset is a schema drop.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

if (process.env.NODE_ENV === "production") {
  console.error("refusing to reset a production database");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.error("DATABASE_URL must point at a local database for reset");
  process.exit(1);
}
const c = new pg.Client({ connectionString: url });
await c.connect();
await c.query("DROP SCHEMA IF EXISTS public CASCADE");
await c.query("CREATE SCHEMA public");
await c.end();
const here = path.dirname(fileURLToPath(import.meta.url));
const prisma = path.resolve(here, "../../node_modules/prisma/build/index.js");
const r = spawnSync(process.execPath, [prisma, "migrate", "deploy"], { cwd: path.resolve(here, ".."), stdio: "inherit", env: process.env });
process.exit(r.status ?? 1);
