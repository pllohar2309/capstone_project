// Dev-only PostgreSQL 15 for machines without Docker. Production/compose uses the UBI postgres image.
// Reads POSTGRES_USER / POSTGRES_PASSWORD / POSTGRES_DB / PGPORT from the environment. Binds 127.0.0.1 only.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const dir = path.join(root, ".pgdata");
const user = process.env.POSTGRES_USER;
const password = process.env.POSTGRES_PASSWORD;
const database = process.env.POSTGRES_DB ?? "complaints";
const port = Number(process.env.PGPORT ?? 5432);
if (!user || !password) {
  console.error("POSTGRES_USER and POSTGRES_PASSWORD must be set (see .env.example)");
  process.exit(1);
}

const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user,
  password,
  port,
  persistent: true,
  postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
});
const fresh = !existsSync(path.join(dir, "PG_VERSION"));
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase(database);
console.error(`postgres ready on 127.0.0.1:${port}/${database}`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
