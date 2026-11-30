// Loads the frozen SDD JSON Schemas (specs/COMPLAINTS-01/contracts/schemas) and validates agent I/O against them at runtime.
// The schemas are the source of truth (constitution 4.1) - agents never ship an unvalidated payload.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";

type AjvInstance = {
  addSchema(schema: object): unknown;
  getSchema(ref: string): ValidateFn | undefined;
};
type ValidateFn = ((data: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null };

// ajv / ajv-formats are CommonJS: under NodeNext the default import is module.exports (the class / plugin function itself).
const unwrap = <T>(m: unknown): T => ((m as { default?: unknown }).default ?? m) as T;
const Ajv2020 = unwrap<new (opts: object) => AjvInstance>(Ajv2020Module);
const addFormats = unwrap<(ajv: AjvInstance) => void>(addFormatsModule);

const SCHEMA_BASE = "https://clearview.example/schemas";

function findSchemaDir(): string {
  if (process.env.SPECS_DIR) return path.resolve(process.env.SPECS_DIR, "COMPLAINTS-01", "contracts", "schemas");
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(dir, "specs", "COMPLAINTS-01", "contracts", "schemas");
    if (existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error("specs/COMPLAINTS-01/contracts/schemas not found (set SPECS_DIR)");
}

/** Directory holding the frozen contracts: schemas/ and tools/. */
export const contractsDir = (): string => path.resolve(findSchemaDir(), "..");

let ajv: AjvInstance | undefined;
function getAjv(): AjvInstance {
  if (ajv) return ajv;
  const instance = new Ajv2020({ allErrors: true, strict: false });
  addFormats(instance);
  const dir = findSchemaDir();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".schema.json"))) {
    instance.addSchema(JSON.parse(readFileSync(path.join(dir, file), "utf8")) as object);
  }
  ajv = instance;
  return instance;
}

/** Thrown when a payload violates its contract. `details` is for server-side logs only - never returned to clients. */
export class SchemaViolation extends Error {
  constructor(readonly schema: string, readonly details: string[]) {
    super(`payload violates ${schema}`);
    this.name = "SchemaViolation";
  }
}

/** Validates `data` against `<schemaFile>#/$defs/<def>`, e.g. validate("agn1-triage", "Output", payload). */
export function validate(schemaFile: string, def: string, data: unknown): void {
  const ref = `${SCHEMA_BASE}/${schemaFile}.schema.json#/$defs/${def}`;
  const fn = getAjv().getSchema(ref);
  if (!fn) throw new Error(`unknown schema ${ref}`);
  if (!fn(data)) {
    throw new SchemaViolation(`${schemaFile}#${def}`, (fn.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`));
  }
}

export function isValid(schemaFile: string, def: string, data: unknown): boolean {
  try {
    validate(schemaFile, def, data);
    return true;
  } catch (e) {
    if (e instanceof SchemaViolation) return false;
    throw e;
  }
}
