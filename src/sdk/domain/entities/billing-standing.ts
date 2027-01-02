/**
 * The billing standing entities (spec issues/2026-12-19-stripe-billing,
 * spec-04): what `admin.billing().standing()`, `admin.billing().settle()`,
 * and `admin.agentAvailability()` answer over `GET /v1/billing/standing`,
 * `POST /v1/billing/settle`, and `GET /v1/agents/availability` of the
 * `2026-12-19` contract, without the stamp. Money is euro cents (items
 * and the due include tax; settlement lines are net), instants ISO-8601
 * strings, empty when unset.
 */

/** Where an unpaid tenant stands; `current` when nothing is overdue. */
export type BillingStage =
  | 'current'
  | 'overdue'
  | 'out-of-credits'
  | 'paused'
  | 'final-notice'
  | 'closure-queue'
  | 'closing'
  | 'closed';

/** One overdue item: a renewal invoice at its amount due, or the usage beyond credits (the overspend debt). */
export interface BillingStandingItem {
  readonly kind: 'renewal' | 'usage';
  /** The Stripe invoice; empty for usage not yet invoiced. */
  readonly invoiceId: string;
  /** The plan's name; empty for the usage item. */
  readonly productName: string;
  /** The renewal period's start; empty for the usage item. */
  readonly periodStart: string;
  readonly amountEurcent: number;
}

/** The standing: the stage, the deadlines from the clock start, and what is owed. */
export interface BillingStanding {
  readonly stage: BillingStage;
  readonly clockStartedAt: string;
  /** Day 7: agents pause after it. */
  readonly payBy: string;
  /** Day 21: the account may be closed after it. */
  readonly keepAccountBy: string;
  readonly items: readonly BillingStandingItem[];
  readonly totalEurcent: number;
  /** The usage the latest declined renewal withdrew, already part of the usage item. */
  readonly withdrawnUsageEurcent: number;
}

/** One net line of a settlement. */
export interface BillingSettlementLine {
  readonly kind: 'plan' | 'usage';
  readonly netEurcent: number;
}

/** A settlement preview: `restart` pays and restarts the overdue plan from today, `pay` pays the usage alone. */
export interface BillingSettlementPreview {
  readonly kind: 'restart' | 'pay';
  /** Empty for `pay`. */
  readonly productName: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly lines: readonly BillingSettlementLine[];
  readonly tax: { readonly treatment: string; readonly ratePercent: string; readonly eurcent: number };
  readonly dueEurcent: number;
}

/** The input of `settle().pay(...)`: the due the customer saw, refused with `due-changed` when it moved. */
export interface BillingSettlementPayInput {
  readonly dueEurcent: number;
}

/** A settlement's answer: `requires-action` carries the 3D Secure client secret, `declined` Stripe's decline code. */
export interface BillingSettlementPayment {
  readonly outcome: 'paid' | 'requires-action' | 'declined';
  readonly clientSecret: string;
  readonly declineCode: string;
}

/** Whether agents can run: `paused` when the agents capability is off for any reason. */
export type AgentAvailabilityState = 'available' | 'needs-credits' | 'paused';

export interface AgentAvailability {
  readonly availability: AgentAvailabilityState;
  /** Whether people can call agents by voice. Missing on a platform from before voice calls, which has none. */
  readonly voiceCalls?: boolean;
}
