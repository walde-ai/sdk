/**
 * The tenant usage reads (spec `issues/2026-11-14-plan-included-usage`):
 * the wallet state of the current billing period and the statement of a
 * day range, as `GET /v1/usage/summary` and `GET /v1/usage/breakdown`
 * answer them. Every instant is an epoch-millisecond number and every
 * credit figure is in micro-credits; the zero sentinel means "none".
 */

/** The plan allowances of the current billing period, one figure per platform dimension. */
export interface UsageAllowances {
  readonly storageGb: number;
  readonly egressGb: number;
  readonly projects: number;
  readonly apiRequests: number;
  readonly apiComputeGbHours: number;
}

/** The wallet state of the current billing period — what the summary read answers (it takes no input). */
export interface UsageSummary {
  /** Epoch ms; zero when there is no live subscription. */
  readonly periodStart: number;
  /** Epoch ms, the renewal instant; zero when there is none. */
  readonly periodEnd: number;
  /** The remaining spendable grant credits of the current period. */
  readonly includedMicroCredits: number;
  /** Epoch ms; equals `periodEnd`; zero when there is none. */
  readonly includedExpiresAt: number;
  /** The remaining spendable balance of every other spendable lot. */
  readonly purchasedMicroCredits: number;
  /** Epoch ms, the earliest expiry among those lots; zero means no expiry. */
  readonly purchasedExpiresAt: number;
  /** The credits drained from lots within the period. */
  readonly usedMicroCredits: number;
  readonly allowances: UsageAllowances;
  /** The period's project-month meter count — the occupancy the `projects` allowance counts. */
  readonly activeProjects: number;
}

/** The platform categories a project's statement can carry, as the meter categories name them. */
export type UsagePlatformCategory = 'storage' | 'egress' | 'apiCompute' | 'project';

/** A unit map: unit name → native integer quantity (`bytes`, `months`, `requests`, `megabyteMilliseconds`). */
export type UsageQuantities = Readonly<Record<string, number>>;

/** One agent's priced credits in the requested range — inference and compute summed. */
export interface UsageAgentLine {
  readonly agentSlug: string;
  readonly microCredits: number;
}

/** One platform category a project consumed: its period-cumulative quantities against the period allowance, split into the included and overage portions. */
export interface UsageProjectItem {
  readonly category: UsagePlatformCategory;
  /** The period-cumulative consumption, whatever range was requested. */
  readonly quantities: UsageQuantities;
  /** The period allowance, in the same units; zeros when the plan carries none. */
  readonly allowance: UsageQuantities;
  readonly includedQuantities: UsageQuantities;
  readonly overageQuantities: UsageQuantities;
  /** The priced cost of the overage portion. */
  readonly overageMicroCredits: number;
}

/** One project's platform statement: an item per consumed category and the project's priced overage total. */
export interface UsageProjectLine {
  readonly projectId: string;
  readonly projectName: string;
  readonly items: readonly UsageProjectItem[];
  readonly overageMicroCredits: number;
}

/** The statement of a day range — what the breakdown read answers. */
export interface UsageBreakdown {
  /** The clamped range, echoed by the server. */
  readonly fromDt: string;
  readonly toDt: string;
  readonly agents: readonly UsageAgentLine[];
  readonly projects: readonly UsageProjectLine[];
  /** The agent credits plus the project overages within the range; never the summary's wallet figures. */
  readonly totalMicroCredits: number;
}

/** The breakdown read's range: ISO dates (`YYYY-MM-DD`), UTC day boundaries. */
export interface UsageBreakdownInput {
  readonly fromDt: string;
  readonly toDt: string;
}
