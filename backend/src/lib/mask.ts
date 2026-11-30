// PII masking used by the secure-query-executor (TOL1) before any record leaves a system-of-record adapter.

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<![\w-])(?:\+?\d[\d\s-]{8,}\d)(?![\w-])/g;
const LONG_DIGITS_RE = /\b\d{8,}\b/g;
const SORT_CODE_RE = /\b\d{2}-\d{2}-\d{2}\b/g;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Masks contact details, long account-like numbers and the customer's own name inside free text. */
export function maskText(text: string, names: string[] = []): string {
  let out = text.replace(EMAIL_RE, "[EMAIL]").replace(SORT_CODE_RE, "[SORT-CODE]").replace(PHONE_RE, "[PHONE]").replace(LONG_DIGITS_RE, "[NUMBER]");
  for (const name of names) {
    const parts = [name, ...name.split(/\s+/)].filter((p) => p.length >= 3);
    for (const p of parts) out = out.replace(new RegExp(`\\b${escapeRe(p)}\\b`, "gi"), "[NAME]");
  }
  return out;
}

/** Keeps the system prefix and the last three characters, e.g. T24-ACC-55012 -> T24-ACC-***012. */
export function maskId(id: string): string {
  const m = /^(.*?)([A-Za-z0-9]{3})$/.exec(id);
  if (!m || id.length < 6) return "***";
  const head = (m[1] as string).replace(/[A-Za-z0-9]+$/, "");
  return `${head}***${m[2]}`;
}
