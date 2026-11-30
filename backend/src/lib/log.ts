// Minimal structured JSON logger for domain events (one JSON object per line). Never log PII, secrets or tokens.
import type { Log } from "../agents/common.js";

const LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LEVELS)[number];

export function createLogger(level: LogLevel = "info"): Log {
  const min = LEVELS.indexOf(level);
  return (e) => {
    const lvl = (e.level as LogLevel | undefined) ?? "info";
    if (LEVELS.indexOf(lvl) < min) return;
    process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...e, level: lvl })}\n`);
  };
}
