import { defineConfig } from "prisma/config";

// DATABASE_URL is supplied by the environment (see .env.example). No credentials live in the repo.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/complaints" },
});
