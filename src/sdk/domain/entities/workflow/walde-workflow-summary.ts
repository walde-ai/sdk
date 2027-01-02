import type { CompiledWorkflowRetry, CompiledWorkflowTrigger } from './compiled-workflow';

/** A number of runs or cases. Walde counts up to 1,000 and then says that there are more. */
export interface WaldeCountedRuns {
  readonly count: number;
  readonly more: boolean;
}

/**
 * What the latest 100 finished runs say. A run is finished when it succeeded
 * or failed; one that a person cancelled does not count. Costs are in
 * micro-credits at the full price, before any allowance of the plan.
 */
export interface WaldeRunFigures {
  /** How many runs the figures come from. */
  readonly runs: number;
  /** How many of them ended without calling for a person. */
  readonly endedWithoutPerson: number;
  /** The median cost of a run. Absent, as `costP90`, while fewer than 10 of the runs have a cost. */
  readonly costP50?: number;
  readonly costP90?: number;
  /** The median time from the start of a run to its end, waits included. */
  readonly timeP50Ms: number;
}

/** A workflow of the site, with what its runs did lately. */
export interface WaldeWorkflowSummary {
  readonly name: string;
  /** `retired` when it left the project. */
  readonly state: 'active' | 'retired';
  /** The version that a new run starts on. Of a retired one, the last it had. */
  readonly version: number;
  readonly publishedAt: string;
  /** What starts it besides a request. Absent when Walde cannot read the definition of the version. */
  readonly triggers?: readonly CompiledWorkflowTrigger[];
  /** The cases that are not resolved and whose latest run is one of this workflow that failed or called for a person. */
  readonly escalated: WaldeCountedRuns;
  readonly inProgress: WaldeCountedRuns;
  /** Over the runs of every version. Absent while fewer than 10 have finished. */
  readonly figures?: WaldeRunFigures;
}

/** Something that a version changed in a step. */
export type WaldeWorkflowStepDifference =
  | { readonly part: 'task' | 'agent' | 'data' | 'routes' }
  /** In seconds: how long an attempt may take, or how long the step waits for a time or an answer. Null when nothing of the step limits it. */
  | { readonly part: 'timeout' | 'wait'; readonly before: number | null; readonly after: number | null }
  | { readonly part: 'retry'; readonly before: CompiledWorkflowRetry; readonly after: CompiledWorkflowRetry };

export interface WaldeWorkflowStepChange {
  /** The key of the step now, or the last one of a step that was removed. */
  readonly key: string;
  readonly change: 'new' | 'removed' | 'renamed' | 'changed';
  /** The key before. Only a renamed step has it. */
  readonly from?: string;
  /** Empty for a step that is new or was removed. */
  readonly details: readonly WaldeWorkflowStepDifference[];
}

/** What a version changed. */
export interface WaldeWorkflowChanges {
  /** The version before. */
  readonly since: number;
  readonly steps: readonly WaldeWorkflowStepChange[];
  /** Whether what starts the workflow changed. */
  readonly triggers: boolean;
}

/** A version of a workflow, with what its runs did. */
export interface WaldeWorkflowVersionSummary {
  readonly version: number;
  readonly publishedAt: string;
  /** Absent for the first version, and for one from before Walde kept the changes. */
  readonly changes?: WaldeWorkflowChanges;
  /** The runs that succeeded or failed on this version. Those that finished before Walde kept their version are not counted. */
  readonly finished: WaldeCountedRuns;
  readonly inProgress: WaldeCountedRuns;
  /** Absent while fewer than 10 runs have finished on this version. */
  readonly figures?: WaldeRunFigures;
}

/** What a step takes in the latest 50 finished runs of a version. */
export interface WaldeStepFigures {
  readonly step: string;
  /** How many of the runs reached the step. */
  readonly runs: number;
  /** The median cost of all attempts of the step in a run. Absent while fewer than 10 of the runs have a cost. */
  readonly costP50?: number;
  /** The median time from the first start of the step to its last end. */
  readonly timeP50Ms: number;
}
