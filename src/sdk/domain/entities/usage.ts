/**
 * The tenant usage reads (spec `issues/2026-11-14-plan-included-usage`):
 * the wallet state of the current billing period and the statement of a
 * day range, as `GET /v1/usage/summary` and `GET /v1/usage/breakdown`
 * answer them. Every instant is an epoch-millisecond number and every
 * credit figure is in micro-credits; the zero sentinel means "none".
 */

/** The plan's `*` allowances of the five platform quantities in force now, one figure per dimension, in the catalog's units. */
export interface UsageAllowances {
  readonly storageGb: number;
  readonly egressGb: number;
  readonly projects: number;
  readonly apiRequests: number;
  readonly apiComputeGbHours: number;
}

/** How an allowance's boundary relates to the period's summed meters: the period total, or an amount kept on average each day. */
export type UsageAllowanceBasis = 'total' | 'daily-average';

/**
 * One allowance in force now, with what the period consumed of it so
 * far. Quantities are in the meter's base unit (tokens, bytes,
 * minutes); `displayFactor` converts them to `displayUnit`.
 */
export interface UsageAllowanceItem {
  /** The meter category the allowance covers (`inference`, `compute`, `storage`, …). */
  readonly category: string;
  /** `*` for any selector of the category, or one selector (a model, a storage class). */
  readonly selector: string;
  /** The meter unit (`inputTokens`, `minutes`, `bytes`, …). */
  readonly unit: string;
  /** The row label: `<selector> · <unit label>`, `Any model · <unit label>`, or the unit label alone. */
  readonly label: string;
  /** The boundary in force now. For `daily-average`, the amount times `displayFactor` times the period's days (byte-days for storage). */
  readonly allowance: number;
  /** Everything the period's meters offered to this allowance so far; may exceed `allowance`. */
  readonly consumed: number;
  /** What the usage beyond every allowance cost, for the meters this allowance was the last to absorb. */
  readonly overageMicroCredits: number;
  /** The display unit of `allowance / displayFactor` (`M tokens`, `GB`, `min`, …). */
  readonly displayUnit: string;
  /** Base units per display unit. */
  readonly displayFactor: number;
  /** The basis the boundary was computed under; a period that started before 2026-12-13 bounds storage as a `total`. */
  readonly basis: UsageAllowanceBasis;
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
  /** Every allowance in force now above zero, in the pricing configuration's category order, then selector (`*` first), then unit; empty without a live subscription. */
  readonly allowanceItems: readonly UsageAllowanceItem[];
  /** The period's project-month meter count — the occupancy the `projects` allowance counts. */
  readonly activeProjects: number;
  /**
   * The product name of the live subscription's plan (`Pro`); the empty
   * string without one. The `2026-12-19` contract adds it; an answer of an
   * earlier contract reads as the empty string.
   */
  readonly planName: string;
}

/** The platform categories a project's statement can carry, as the meter categories name them. */
export type UsagePlatformCategory = 'storage' | 'egress' | 'apiCompute' | 'containerCompute' | 'storeStorage' | 'storeRequests' | 'ledgerEntries' | 'feeds' | 'project';

/** A unit map: unit name → native integer quantity (`bytes`, `months`, `requests`, `megabyteMilliseconds`, `vcpuMinutes`, `memoryGigabyteMinutes`, `diskGigabyteMinutes`, `readUnits`, `writeUnits`, `entries`, `operations`, `connectionMinutes`). */
export type UsageQuantities = Readonly<Record<string, number>>;

/** One agent's priced credits in the requested range — inference and compute summed. */
export interface UsageAgentLine {
  readonly agentSlug: string;
  /** The full price of the agent's usage. */
  readonly microCredits: number;
  /** The part of `microCredits` beyond the plan's allowances — what the tenant was charged; zero when the plan covered it all. */
  readonly overageMicroCredits: number;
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

/** What one workflow of one project cost in the requested range, all its stages together. */
export interface UsageWorkflowLine {
  /** Empty when no project claims the workflow's site. */
  readonly projectId: string;
  /** Empty when the project cannot be resolved. */
  readonly projectName: string;
  readonly workflow: string;
  /** Model and compute cost at full price, before the plan's allowances. */
  readonly microCredits: number;
}

/** The statement of a day range — what the breakdown read answers. */
export interface UsageBreakdown {
  /** The clamped range, echoed by the server. */
  readonly fromDt: string;
  readonly toDt: string;
  readonly agents: readonly UsageAgentLine[];
  readonly projects: readonly UsageProjectLine[];
  /** The most expensive first. The same usage is part of `agents` and `projects`, so `totalMicroCredits` leaves it out. */
  readonly workflows: readonly UsageWorkflowLine[];
  /** What the range cost: the agents' credits beyond the plan's allowances plus the project overages; never the summary's wallet figures. */
  readonly totalMicroCredits: number;
}

/** The breakdown read's range: ISO dates (`YYYY-MM-DD`), UTC day boundaries. */
export interface UsageBreakdownInput {
  readonly fromDt: string;
  readonly toDt: string;
}
