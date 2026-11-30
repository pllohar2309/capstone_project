import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";

export * from "./generated/client.js";
export * from "./domain.js";

let singleton: PrismaClient | undefined;

/** Creates (once) a PrismaClient on the pg driver adapter. DATABASE_URL comes from the environment. */
export function getPrisma(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (singleton) return singleton;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const adapter = new PrismaPg({ connectionString });
  singleton = new PrismaClient({ adapter });
  return singleton;
}

export async function disconnectPrisma(): Promise<void> {
  if (singleton) {
    await singleton.$disconnect();
    singleton = undefined;
  }
}
