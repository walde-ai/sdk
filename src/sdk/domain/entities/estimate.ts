/**
 * The estimate lifecycle state (the estimate-entity spec). `READY` is the
 * presenting state — the estimate is frozen until reopened to `DRAFT` or
 * archived; `ARCHIVED` is terminal.
 */
export type EstimateState = 'DRAFT' | 'READY' | 'ARCHIVED';

/** The closed cadence vocabulary of a financial line. */
export type EstimateCadence = 'one-off' | 'monthly' | 'yearly';

/** The closed risk-level vocabulary of a scope module's risk block. */
export type EstimateRiskLevel = 'low' | 'medium' | 'high';

/** The closed inclusion vocabulary of a scope module. */
export type EstimateInclusion = 'core' | 'optional';

/**
 * The author identity stamped on an estimate event: the display name, the
 * hidden user id (the empty string for agent-authored events), and the
 * avatar discriminator — `user` renders the neutral avatar, `agent` the
 * brand-colored one.
 */
export interface EstimateEventAuthor {
  name: string;
  userId: string;
  authorType: 'user' | 'agent';
}

export interface EstimateComment {
  author: EstimateEventAuthor;
  content: string;
  timestamp: string;
}

export interface EstimateEnvelope {
  id: string;
  tenantId: string;
  /** The empty string when the estimate is unlinked. */
  projectId: string;
  title: string;
  state: EstimateState;
  createdAt: string;
}

/** One requirement entry: a simple sentence and one to three solutions. */
export interface EstimateRequirementEntry {
  sentence: string;
  solutions: string[];
}

/** A scope module's risk block: a level and the mandatory explanation. */
export interface EstimateModuleRisk {
  level: EstimateRiskLevel;
  note: string;
}

/**
 * One module of the scope of work. `opportunity` is an authored flag (a
 * selling decision), never derived from margin.
 */
export interface EstimateScopeModule {
  moduleId: string;
  title: string;
  description: string;
  category: string;
  inclusion: EstimateInclusion;
  opportunity: boolean;
  risk?: EstimateModuleRisk;
}

/** One lifecycle phase; week ranges are derived, never stored. */
export interface EstimateLifecyclePhase {
  name: string;
  durationWeeks: number;
  description: string;
  gateway: string;
}

/**
 * One financial investment line. Deliberately carries no scope field: the
 * core/optional chip is derived from the referenced module's `inclusion`.
 * `costCents` is the single internal cost value — the rounded midpoint of
 * the author's internal sizing range — a positive integer in minor units,
 * absent when the cost is genuinely unknown.
 */
export interface EstimateFinancialLine {
  moduleId: string;
  cadence: EstimateCadence;
  priceCents: number;
  costCents?: number;
}

/**
 * The payload of an estimate `edit` event. Each present section key is a
 * full snapshot. `language` and `currency` are legal on the creating event
 * only.
 */
export interface EstimateEditPayload {
  title?: string;
  state?: EstimateState;
  language?: string;
  currency?: string;
  methodology?: string;
  executiveSummary?: string;
  requirements?: EstimateRequirementEntry[];
  scope?: EstimateScopeModule[];
  lifecycle?: EstimateLifecyclePhase[];
  financials?: EstimateFinancialLine[];
}

export interface EstimateCommentAddPayload {
  content: string;
}

export type EstimateEventType = 'edit' | 'commentAdd';

export class EstimateEvent {
  constructor(
    public readonly id: string,
    public readonly estimateId: string,
    public readonly type: EstimateEventType,
    public readonly author: EstimateEventAuthor,
    public readonly timestamp: string,
    public readonly payload: Record<string, any>
  ) {}
}

/**
 * The client-facing materialised Estimate. Absent sections read back as
 * their empty values (the server backfills on the wire), and `language`
 * and `currency` are immutable facts of the creating event.
 */
export class Estimate {
  constructor(
    public readonly id: string,
    public readonly tenantId: string,
    public readonly projectId: string,
    public readonly title: string,
    public readonly state: EstimateState,
    public readonly language: string,
    public readonly currency: string,
    public readonly createdAt: string,
    public readonly methodology: string,
    public readonly executiveSummary: string,
    public readonly requirements: EstimateRequirementEntry[],
    public readonly scope: EstimateScopeModule[],
    public readonly lifecycle: EstimateLifecyclePhase[],
    public readonly financials: EstimateFinancialLine[],
    public readonly comments: EstimateComment[]
  ) {}
}
