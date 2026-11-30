// Resolution letters (ATS13): FCA DISP templates, the mandatory-clause check and the HTML sanitiser.
//   AC-5.2  SRC (DISP 1.4) if within 3 business days of receipt, else final response (DISP 1.6); Financial Ombudsman Service
//           wording is mandatory; the letter states the ENG1 redress figure exactly and no other GBP figure.
// The clause check is code. A model (or a human editor) can change the prose but cannot remove a mandatory clause without
// the case being routed to a person (HitlReason letter_clause_check_failed).
import sanitizeHtml from "sanitize-html";
import { addBusinessDays, CATEGORY_LABEL, type IssueCategory } from "@clearview/db/domain";

export type TemplateId = "SRC-DISP-1.4-v1" | "FINAL-DISP-1.6-v1";
export type DeadlineType = "SRC_DISP_1_4" | "FINAL_DISP_1_6";

export const TEMPLATE_FOR: Record<DeadlineType, TemplateId> = { SRC_DISP_1_4: "SRC-DISP-1.4-v1", FINAL_DISP_1_6: "FINAL-DISP-1.6-v1" };
export const FOS_URL = "www.financial-ombudsman.org.uk";

/** AC-5.2 / BR-13: SRC if the letter goes out by close of the third business day after receipt, else final response (BR-14). */
export function deadlineTypeFor(receivedAt: Date, asOf: Date): DeadlineType {
  return asOf.getTime() <= addBusinessDays(receivedAt, 3).getTime() ? "SRC_DISP_1_4" : "FINAL_DISP_1_6";
}

const ALLOWED_TAGS = ["p", "br", "strong", "em", "ul", "ol", "li", "h3"];
/** Strict allow-list: no attributes, no links, no scripts. Used for model output and for human edits (stored XSS defence). */
export function sanitiseLetterHtml(html: string): string {
  return sanitizeHtml(html, { allowedTags: ALLOWED_TAGS, allowedAttributes: {}, disallowedTagsMode: "discard" }).trim();
}
export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const plainText = (html: string): string => sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

export const formatPounds = (pence: number): string => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const POUND_RE = /£\s?\d[\d,]*(?:\.\d{1,2})?/g;
export const poundFigures = (text: string): string[] => (text.match(POUND_RE) ?? []).map((m) => m.replace(/\s/g, ""));

export interface ClauseCheck {
  present: boolean;
  missing: string[];
}

export interface ClauseParams {
  template: TemplateId;
  outcome: "upheld" | "not_upheld";
  redressPence: number;
}

/** The mandatory-clause check (FOS referral + regulatory wording + exact redress figure). Deterministic. */
export function checkClauses(bodyHtml: string, p: ClauseParams): ClauseCheck {
  const text = plainText(bodyHtml);
  const missing: string[] = [];
  if (!/Financial Ombudsman Service/i.test(text)) missing.push("fos_referral");
  if (!/right to refer|refer your complaint|refer it to/i.test(text)) missing.push("right_to_refer");
  if (!text.includes(FOS_URL)) missing.push("fos_contact");
  const ref = p.template === "SRC-DISP-1.4-v1" ? "DISP 1.4" : "DISP 1.6";
  if (!text.includes(ref)) missing.push("regulatory_reference");
  if (p.template === "FINAL-DISP-1.6-v1" && !/six months/i.test(text)) missing.push("six_month_time_limit");
  const figures = poundFigures(text);
  if (p.outcome === "upheld" && p.redressPence > 0) {
    if (!figures.includes(formatPounds(p.redressPence))) missing.push("redress_figure");
    if (figures.some((f) => f !== formatPounds(p.redressPence))) missing.push("unexpected_gbp_figure");
  } else if (figures.length > 0) {
    missing.push("unexpected_gbp_figure");
  }
  return { present: missing.length === 0, missing };
}

export interface LetterParams {
  template: TemplateId;
  displayName: string;
  caseId: string;
  category: IssueCategory;
  outcome: "upheld" | "not_upheld";
  scope: "full" | "partial" | "none";
  redressPence: number;
  dispCitations: string[];
  vulnerable: boolean;
  /** One short customer-safe reason (never raw model reasoning, never PII). */
  rationale: string;
}

/** Deterministic template. The default letter provider and the safe fallback for any model that fails the clause check. */
export function renderLetter(p: LetterParams): string {
  const name = escapeHtml(p.displayName);
  const label = escapeHtml(CATEGORY_LABEL[p.category].toLowerCase());
  const ref = p.template === "SRC-DISP-1.4-v1" ? "DISP 1.4" : "DISP 1.6";
  const parts: string[] = [`<p>Dear ${name},</p>`];

  parts.push(
    p.template === "SRC-DISP-1.4-v1"
      ? `<p>Thank you for contacting Clearview Retail Bank about your complaint (reference ${escapeHtml(p.caseId)}) concerning ${label}. This is our summary resolution communication under the FCA rules in ${ref}.</p>`
      : `<p>Thank you for your complaint (reference ${escapeHtml(p.caseId)}) concerning ${label}. This is our final response under the FCA rules in ${ref}.</p>`,
  );
  parts.push("<h3>Our decision</h3>");
  if (p.outcome === "upheld") {
    parts.push(`<p>We have ${p.scope === "partial" ? "partly upheld" : "upheld"} your complaint. ${escapeHtml(p.rationale)}</p>`);
    parts.push(`<p>We will pay you <strong>${formatPounds(p.redressPence)}</strong> in total to put this right, including compensation for the inconvenience caused. We apologise for the trouble this has caused you.</p>`);
  } else {
    parts.push(`<p>We have carefully reviewed your complaint and have not upheld it. ${escapeHtml(p.rationale)} We are sorry that we could not reach a different outcome.</p>`);
  }
  if (p.vulnerable) {
    parts.push("<p>We want to make sure you get the support you need. If you would like this letter in a different format, or would prefer us to contact you in another way, please tell us and we will arrange it.</p>");
  }
  parts.push("<h3>If you are not satisfied</h3>");
  parts.push(
    `<p>You have the right to refer your complaint to the Financial Ombudsman Service, which is a free and independent service. ${
      p.template === "FINAL-DISP-1.6-v1"
        ? "You must do so within six months of the date of this final response. "
        : "You may also ask us for a final response if you are not happy with this summary resolution. "
    }You can contact them at ${FOS_URL}.</p>`,
  );
  parts.push("<p>Yours sincerely,<br>Complaints Resolution Team<br>Clearview Retail Bank plc</p>");
  return sanitiseLetterHtml(parts.join("\n"));
}

/** Customer-safe, rule-based one-liner for the letter. Never exposes model reasoning, citations ids or other customers. */
export function customerRationale(p: { outcome: "upheld" | "not_upheld"; category: IssueCategory }): string {
  const up: Record<IssueCategory, string> = {
    duplicate_charges_wrong_fees: "Our review found that a fee was charged in error.",
    atm_payment_failures: "Our review found that a transaction was taken from your account but not completed as it should have been.",
    unauthorised_transactions: "Our review found that card transactions on your account were not authorised by you.",
    mortgage_loan_disputes: "Our review found that a charge on your mortgage was not applied in line with your contract.",
    account_closure_switching: "Our review found that we delayed closing your account or completing your switch.",
    data_privacy_concerns: "Our review found that your personal data was not handled as it should have been.",
  };
  const down: Record<IssueCategory, string> = {
    duplicate_charges_wrong_fees: "The fee was applied in line with our published tariff.",
    atm_payment_failures: "Our records show the transaction was completed as instructed.",
    unauthorised_transactions: "Our records show you had used this merchant before, so we believe the transactions were made with your authority.",
    mortgage_loan_disputes: "The charge was permitted by the terms of your mortgage contract.",
    account_closure_switching: "Your account was closed within our standard process time.",
    data_privacy_concerns: "Our records show your consent was recorded and your data was handled in line with our policy.",
  };
  return (p.outcome === "upheld" ? up : down)[p.category];
}
