// Role-based access control. ENFORCED SERVER-SIDE on every request (constitution: never trust client-side checks).
//   BR-03  redress > GBP 150 needs a supervisor (lead or above)
//   BR-08  approval matrix: analyst <= 50, lead <= 250, manager <= 1,000. A redress above the reviewer's ceiling is NOT
//          approved: it is auto-escalated one tier. Above GBP 1,000 only the compliance role (head of complaints) can approve.
//   BR-09  marker review: vulnerable-customer specialist (or a lead and above)
//   BR-12  legal-threat and < 48h-deadline cases: operations manager (or above) must approve; they never auto-dispatch
import { APPROVAL_CEILING_PENCE, REDRESS_HARD_STOP_PENCE, type Role } from "@clearview/db/domain";

export const ROLE_RANK: Record<Role, number> = { analyst: 1, vulnerable_specialist: 1, lead: 2, manager: 3, ops_manager: 3, compliance: 4 };

export const ROLE_CEILING_PENCE: Record<Role, number> = {
  analyst: APPROVAL_CEILING_PENCE.analyst,
  vulnerable_specialist: APPROVAL_CEILING_PENCE.analyst,
  lead: APPROVAL_CEILING_PENCE.lead,
  manager: APPROVAL_CEILING_PENCE.manager,
  ops_manager: APPROVAL_CEILING_PENCE.manager,
  compliance: Number.MAX_SAFE_INTEGER,
};

/** Escalation ladder for approvals (BR-08) and for review-SLA breaches (BR-09..12). */
export const ESCALATION_LADDER: Role[] = ["analyst", "lead", "manager", "compliance"];

export function nextRole(role: Role): Role {
  if (role === "ops_manager") return "compliance";
  const rank = ROLE_RANK[role];
  return ESCALATION_LADDER.find((r) => ROLE_RANK[r] > rank) ?? "compliance";
}

/** Persona accounts for the development login (production uses OIDC/SAML - deferred). */
export interface Persona { id: string; name: string; role: Role }
export const PERSONAS: readonly Persona[] = [
  { id: "analyst.patel", name: "A. Patel (Complaints Analyst)", role: "analyst" },
  { id: "specialist.chen", name: "V. Chen (Vulnerable Customer Specialist)", role: "vulnerable_specialist" },
  { id: "lead.okafor", name: "L. Okafor (Complaints Lead Analyst)", role: "lead" },
  { id: "manager.rossi", name: "M. Rossi (Complaints Manager)", role: "manager" },
  { id: "ops.hughes", name: "O. Hughes (Complaints Operations Manager)", role: "ops_manager" },
  { id: "compliance.novak", name: "C. Novak (Head of Complaints / Compliance)", role: "compliance" },
];
export const personaById = (id: string): Persona | undefined => PERSONAS.find((p) => p.id === id);

export const MARKER_REVIEW_ROLES: readonly Role[] = ["vulnerable_specialist", "lead", "manager", "compliance"];
export const OVERRIDE_ROLES: readonly Role[] = ["lead", "manager", "ops_manager", "compliance"];
export const OPERATE_ROLES: readonly Role[] = ["ops_manager", "manager", "compliance"];

export interface ApprovalContext {
  redressPence: number;
  legalThreat: boolean;
  deadlineUnder48h: boolean;
}

export type ApprovalDecision =
  | { ok: true }
  | { ok: false; code: "ROLE_NOT_PERMITTED"; requiredRank: number }
  | { ok: false; code: "CEILING_EXCEEDED"; escalateTo: Role };

export function requiredRankFor(ctx: ApprovalContext): number {
  let rank = 1;
  if (ctx.redressPence > REDRESS_HARD_STOP_PENCE) rank = Math.max(rank, 2);
  if (ctx.legalThreat || ctx.deadlineUnder48h) rank = Math.max(rank, 3);
  return rank;
}

/**
 * Who may approve dispatch of this case, and what happens when the amount is above their ceiling.
 * BR-08 first: an amount above the reviewer's ceiling is auto-escalated ONE tier (never approved, never refused).
 * Then BR-03 / BR-12: legal-threat, < 48h-deadline and > GBP 150 cases need a minimum seniority regardless of the matrix.
 */
export function decideApproval(role: Role, ctx: ApprovalContext): ApprovalDecision {
  if (ctx.redressPence > ROLE_CEILING_PENCE[role]) return { ok: false, code: "CEILING_EXCEEDED", escalateTo: nextRole(role) };
  const need = requiredRankFor(ctx);
  if (ROLE_RANK[role] < need) return { ok: false, code: "ROLE_NOT_PERMITTED", requiredRank: need };
  return { ok: true };
}
/** Lowest role that may approve this case (used to extend a ticket's required roles after a redress override). */
export function approverFor(ctx: ApprovalContext): Role {
  const need = requiredRankFor(ctx);
  for (const r of ESCALATION_LADDER) if (ROLE_RANK[r] >= need && ROLE_CEILING_PENCE[r] >= ctx.redressPence) return r;
  return "compliance";
}

/**
 * May this role work a review ticket? Yes if the ticket names the role, or the role outranks every required role
 * (a lead can cover an analyst ticket; an analyst cannot cover a lead ticket). The ops manager and the complaints manager
 * are peers; compliance can act on anything.
 */
export function canActOnTicket(role: Role, requiredRoles: readonly string[]): boolean {
  if (role === "compliance") return true;
  if (requiredRoles.length === 0) return ROLE_RANK[role] >= 1;
  if (requiredRoles.includes(role)) return true;
  if ((role === "manager" && requiredRoles.includes("ops_manager")) || (role === "ops_manager" && requiredRoles.includes("manager"))) return true;
  const top = Math.max(...requiredRoles.map((r) => ROLE_RANK[r as Role] ?? 1));
  return ROLE_RANK[role] > top;
}
