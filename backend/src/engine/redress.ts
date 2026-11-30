// ENG1 - deterministic redress and delegated-authority rules (ATS11). Never calls an LLM. All money is integer pence.
//   BR-07  redress = verified loss + band payout (minor 25 / moderate 200 / severe 500 pounds) when upheld, otherwise 0
//   BR-08  approval matrix: analyst <= 50, lead <= 250, manager <= 1,000 pounds; above that the case exceeds delegated authority
//   BR-03  redress hard-stop is STRICTLY greater than 150.00 (15,000p): 150.00 passes, 150.01 stops
import {
  APPROVAL_CEILING_PENCE, REDRESS_BAND_PENCE, REDRESS_HARD_STOP_PENCE, type ApprovalTier, type RedressBand,
} from "@clearview/db/domain";

export interface RedressResult {
  redressPence: number;
  verifiedLossPence: number;
  bandPayoutPence: 0 | 2500 | 20000 | 50000;
  approvalTier: ApprovalTier;
  exceedsDelegatedAuthority: boolean;
}

export function approvalTierFor(redressPence: number): { tier: ApprovalTier; exceeds: boolean } {
  if (redressPence <= APPROVAL_CEILING_PENCE.analyst) return { tier: "analyst", exceeds: false };
  if (redressPence <= APPROVAL_CEILING_PENCE.lead) return { tier: "lead", exceeds: false };
  return { tier: "manager", exceeds: redressPence > APPROVAL_CEILING_PENCE.manager };
}

export function calculateRedress(p: { outcome: "upheld" | "not_upheld"; band: RedressBand | null; verifiedLossPence: number }): RedressResult {
  if (!Number.isInteger(p.verifiedLossPence) || p.verifiedLossPence < 0) throw new RangeError("verifiedLossPence must be a non-negative integer");
  const upheld = p.outcome === "upheld";
  const bandPayoutPence = (upheld && p.band ? REDRESS_BAND_PENCE[p.band] : 0) as RedressResult["bandPayoutPence"];
  const redressPence = upheld ? p.verifiedLossPence + bandPayoutPence : 0;
  const { tier, exceeds } = approvalTierFor(redressPence);
  return { redressPence, verifiedLossPence: upheld ? p.verifiedLossPence : 0, bandPayoutPence, approvalTier: tier, exceedsDelegatedAuthority: exceeds };
}

/** BR-03: strictly greater than GBP 150.00. */
export const redressOverHardStop = (redressPence: number): boolean => redressPence > REDRESS_HARD_STOP_PENCE;

/** The next approval tier up (BR-08 auto-escalation when a reviewer's ceiling is exceeded). */
export function nextTier(tier: ApprovalTier): ApprovalTier {
  return tier === "analyst" ? "lead" : "manager";
}
