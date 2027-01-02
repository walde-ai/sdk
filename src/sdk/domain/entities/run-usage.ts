/** How many runs one page holds at most. The platform has the same limit (`packages/api/src/domain/interactors/run-usage/list-run-usage.ts`). */
export const MOST_RUNS_OF_A_USAGE_PAGE = 1_000;

/** How many days before today (UTC) can be read. All meters of a day this old are still there, and those of an older one are not. */
export const USAGE_DAYS_BEFORE_TODAY = 34;

/** How many runs a page holds when nobody says how many. */
export const RUNS_OF_A_USAGE_PAGE = 200;

/** What one model used in a run. The four token counts are separate. */
export interface RunModelUsage {
  /** The name that `model` of an agent has, such as `anthropic/claude-sonnet-5`. */
  readonly model: string;
  /** Without what the cache served. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly microCredits: number;
}

/** What one run of an agent used. A credit is 1,000,000 micro-credits. */
export interface RunUsage {
  /** The id that a tool sees as `this.context.run.id`. Empty for what no run used: the speech of voice calls. */
  readonly runId: string;
  /** As in `breakdown()`: `tenant/<name>` for an agent of the account, and the plain name for one of Walde's. */
  readonly agentSlug: string;
  /** Empty when the run worked for several projects or for none. */
  readonly projectId: string;
  /** One entry for each model, by its name. */
  readonly models: readonly RunModelUsage[];
  /** The container of one of Walde's agents. That of an agent of the account is a cost of its project, and 0 here. */
  readonly computeMinutes: number;
  readonly computeMicroCredits: number;
  /** All of it at full price, before the plan's allowances. */
  readonly microCredits: number;
  /** Whether the figures can still change. Those of a day are final on the evening (UTC) of the third day after it. */
  readonly isFinal: boolean;
}

/** What a run used on one UTC day. A run that works across midnight has one for each day. */
export interface RunDayUsage extends RunUsage {
  /** `YYYY-MM-DD`. */
  readonly day: string;
}

export interface RunUsagePage {
  readonly fromDt: string;
  readonly toDt: string;
  /** By day, then by run id. A page can have none and still be followed by another one. */
  readonly runs: readonly RunDayUsage[];
  /** The `cursor` of the next page, or empty at the end. */
  readonly nextCursor: string;
}

/** Which runs to read. */
export interface RunUsageQuery {
  /** The first UTC day, `YYYY-MM-DD`: at most 34 days before today. */
  readonly fromDt: string;
  /** The last UTC day, `YYYY-MM-DD`. */
  readonly toDt: string;
  /** Only the runs of this project. */
  readonly projectId?: string;
  /** Only the runs of this agent, named as in {@link RunUsage.agentSlug}. */
  readonly agentSlug?: string;
  /** 1 to 1,000 runs a page, and 200 when it is left out. */
  readonly limit?: number;
  /** The `nextCursor` of the page before. Left out or empty for the first page. */
  readonly cursor?: string;
}
