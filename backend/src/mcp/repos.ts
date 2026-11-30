// Read-only data access behind TOL1 (mocked T24 / CAMS / FSC / IVR systems of record).
// Two implementations share one interface: Postgres (runtime) and the in-memory fixture set (unit tests, offline eval).
import type { PrismaClient } from "@clearview/db";
import type { CamsFx, FixtureSet, FscFx, IvrFx, T24Fx } from "@clearview/db/fixtures";
import type { MarkerId } from "@clearview/db/domain";

export type MockTarget = "T24" | "CAMS" | "FSC" | "IVR" | "CONTEXT" | "AUDIT" | "NOTIFY";

export interface CaseContext {
  /** Ingestion clock; the 90-day evidence window is anchored here. */
  asOf: Date;
  faults: { target: MockTarget; mode: string }[];
}
export interface CustomerContext {
  displayName: string;
  hasCard: boolean;
  kycFlags: MarkerId[];
}

export interface SystemRepo {
  caseContext(caseId: string): Promise<CaseContext | null>;
  customer(customerId: string): Promise<CustomerContext | null>;
  t24(customerId: string, from: Date, to: Date, accountId?: string): Promise<T24Fx[]>;
  cams(customerId: string, from: Date, to: Date, accountId?: string): Promise<CamsFx[]>;
  fsc(customerId: string, from: Date, to: Date): Promise<FscFx[]>;
  ivr(customerId: string, from: Date, to: Date): Promise<IvrFx[]>;
}

const within = (d: Date, from: Date, to: Date): boolean => d.getTime() >= from.getTime() && d.getTime() <= to.getTime();

export class FixtureRepo implements SystemRepo {
  constructor(private readonly fx: FixtureSet) {}
  async caseContext(caseId: string): Promise<CaseContext | null> {
    const c = this.fx.cases.find((x) => x.caseId === caseId);
    return c ? { asOf: this.fx.now, faults: c.faults } : null;
  }
  async customer(customerId: string): Promise<CustomerContext | null> {
    const c = this.fx.customers.find((x) => x.customerId === customerId);
    return c ? { displayName: c.displayName, hasCard: c.hasCard, kycFlags: c.kycFlags } : null;
  }
  async t24(customerId: string, from: Date, to: Date, accountId?: string): Promise<T24Fx[]> {
    return this.fx.t24.filter((t) => t.customerId === customerId && within(t.postingDate, from, to) && (!accountId || t.accountId === accountId));
  }
  async cams(customerId: string, from: Date, to: Date, accountId?: string): Promise<CamsFx[]> {
    return this.fx.cams.filter((t) => t.customerId === customerId && within(t.authAt, from, to) && (!accountId || t.accountId === accountId));
  }
  async fsc(customerId: string, from: Date, to: Date): Promise<FscFx[]> {
    return this.fx.fsc.filter((t) => t.customerId === customerId && within(t.occurredAt, from, to));
  }
  async ivr(customerId: string, from: Date, to: Date): Promise<IvrFx[]> {
    return this.fx.ivr.filter((t) => t.customerId === customerId && within(t.callAt, from, to));
  }
}

export class PrismaRepo implements SystemRepo {
  constructor(private readonly db: PrismaClient) {}
  async caseContext(caseId: string): Promise<CaseContext | null> {
    const c = await this.db.case.findUnique({ where: { caseId }, select: { createdAt: true, mockFaults: { select: { target: true, mode: true } } } });
    return c ? { asOf: c.createdAt, faults: c.mockFaults as { target: MockTarget; mode: string }[] } : null;
  }
  async customer(customerId: string): Promise<CustomerContext | null> {
    const c = await this.db.customer.findUnique({ where: { customerId } });
    return c ? { displayName: c.displayName, hasCard: c.hasCard, kycFlags: c.kycFlags as MarkerId[] } : null;
  }
  async t24(customerId: string, from: Date, to: Date, accountId?: string): Promise<T24Fx[]> {
    const rows = await this.db.t24Transaction.findMany({ where: { customerId, postingDate: { gte: from, lte: to }, ...(accountId ? { accountId } : {}) }, orderBy: { postingDate: "asc" } });
    return rows as unknown as T24Fx[];
  }
  async cams(customerId: string, from: Date, to: Date, accountId?: string): Promise<CamsFx[]> {
    const rows = await this.db.camsAuthorisation.findMany({ where: { customerId, authAt: { gte: from, lte: to }, ...(accountId ? { accountId } : {}) }, orderBy: { authAt: "asc" } });
    return rows as unknown as CamsFx[];
  }
  async fsc(customerId: string, from: Date, to: Date): Promise<FscFx[]> {
    const rows = await this.db.fscInteraction.findMany({ where: { customerId, occurredAt: { gte: from, lte: to } }, orderBy: { occurredAt: "asc" } });
    return rows as unknown as FscFx[];
  }
  async ivr(customerId: string, from: Date, to: Date): Promise<IvrFx[]> {
    const rows = await this.db.ivrCall.findMany({ where: { customerId, callAt: { gte: from, lte: to } }, orderBy: { callAt: "asc" } });
    return rows as unknown as IvrFx[];
  }
}
