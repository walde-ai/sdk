import type { CasePerson } from './walde-case';

/** In micro-credits, at the full price before any allowance of the plan. */
export interface WaldeCaseCost {
  readonly modelMicroCredits: number;
  readonly computeMicroCredits: number;
  readonly totalMicroCredits: number;
}

/** What a person can do to a run. */
export type CaseRunOperation = 'pause' | 'resume' | 'cancel' | 'restore' | 'move';

/** A run of a case. */
export interface WaldeCaseExecution {
  readonly id: string;
  readonly workflow: string;
  readonly version: number;
  readonly status: 'pending' | 'running' | 'waiting' | 'paused' | 'succeeded' | 'failed' | 'cancelled';
  /** The step the run is on, with its latest attempt, or null when it is on none. */
  readonly current: {
    readonly step: string;
    readonly entry: number;
    readonly iteration: number;
    /** How many items the list of a loop has; `iteration` counts them from 0. Null for a step that runs once, and before the first attempt. */
    readonly iterations: number | null;
    /** 0 before the first attempt. */
    readonly attempt: number;
    /** `cancelled` when somebody stopped the run during the attempt. */
    readonly attemptStatus: 'none' | 'running' | 'succeeded' | 'failed' | 'timed-out' | 'cancelled';
  } | null;
  /**
   * What the state of the run allows now, whoever asks. Empty for a run that
   * has ended and is not the latest of its case. `move` is there when the
   * workflow has a newer version, which can still refuse the run.
   */
  readonly operations: readonly CaseRunOperation[];
  /** The number of the last event of the run. It grows with every change, so two reads with one number have found the same run. */
  readonly latestSeq: number;
  readonly startedAt: string;
  readonly updatedAt: string;
  /** Absent when no cost is known, because a zero reads as free. */
  readonly cost?: WaldeCaseCost;
}

/** A post of a step that is not on the case, because it breaks a rule. */
export interface WaldeCaseDroppedPost {
  /** `unknown` for a post of a kind that Walde does not have. */
  readonly kind: 'comment' | 'title' | 'category' | 'tag' | 'file' | 'unknown';
  /** Such as `case/unknown-category`. */
  readonly code: string;
  readonly message: string;
}

/** What a human step asked, and whom. */
export interface WaldeCaseQuestion {
  readonly person: CasePerson;
  /** Markdown, as the project wrote it. */
  readonly text: string;
  /** What the person can choose from, in the order they see it. Empty when they answer in their own words. */
  readonly choices: readonly { readonly key: string; readonly label: string }[];
  /** When the person was asked, or null while the question has not reached them, because they answer another one first. */
  readonly askedAt: string | null;
}

/** One attempt of a step in a run of a case. */
export interface WaldeCaseAttempt {
  /** Names the run too, so `payload({ attemptId, part })` finds the attempt also after a new run has started. */
  readonly id: string;
  readonly step: string;
  /** Tells two visits of one step apart. */
  readonly entry: number;
  readonly iteration: number;
  /** How many items the list of a loop has; `iteration` counts them from 0. Null for a step that runs once. */
  readonly iterations: number | null;
  /** Counted from 1 within a visit and an iteration. */
  readonly attempt: number;
  /** The kind of the step in the definition. */
  readonly kind: string;
  /** The run of the agent that the attempt started, or null for a step of another kind. */
  readonly runId: string | null;
  /** `cancelled` when somebody stopped the run during the attempt. It then has no result and no error. */
  readonly status: 'running' | 'succeeded' | 'failed' | 'timed-out' | 'cancelled';
  readonly workflowVersion: number;
  /** The version of the task that the attempt runs, or null for a wait. */
  readonly task: { readonly name: string; readonly version: number } | null;
  readonly hasInput: boolean;
  readonly hasOutput: boolean;
  readonly error: { readonly code: string; readonly message: string } | null;
  /**
   * When the next attempt of the step starts, as planned when this one ended,
   * or null when none follows. A run that was cancelled since starts none.
   */
  readonly retryAt: string | null;
  readonly startedAt: string;
  /** Null while the attempt runs. */
  readonly endedAt: string | null;
  /** Where the attempt ran, or null while it runs and when it reached no compute. */
  readonly runtime: { readonly kind: 'lambda' | 'container'; readonly name: string } | null;
  /** Where its log is, or null as `runtime` is. Without a `stream`, the `requestId` finds the lines. */
  readonly logs: { readonly group: string; readonly stream: string | null; readonly requestId: string } | null;
  /** What the step posted to the case in vain, and why. */
  readonly droppedPosts: readonly WaldeCaseDroppedPost[];
  /** Null for a step of another kind, and until the wait for the person begins. */
  readonly question: WaldeCaseQuestion | null;
  /** Absent as on the run. */
  readonly cost?: WaldeCaseCost;
}

/** The way a run took out of a step. */
export interface WaldeCaseTransition {
  readonly at: string;
  /** The step that the run left. */
  readonly from: string;
  /** What ended the step, as the route names it. */
  readonly on: string;
  /** The position of the route among the routes of the step. */
  readonly route: number;
  /** The condition that held, as the definition has it. */
  readonly when: Readonly<Record<string, unknown>>;
  readonly target:
    | { readonly kind: 'step'; readonly key: string }
    | { readonly kind: 'end' }
    | { readonly kind: 'escalate'; readonly reason: string };
}

/** What a run was started with. */
export interface WaldeCaseRequest {
  readonly executionId: string;
  readonly request: unknown;
}

/** The state that the latest run of a case left, or has now. */
export interface WaldeCaseState {
  readonly executionId: string;
  readonly workflow: string;
  readonly version: number;
  readonly state: Readonly<Record<string, unknown>>;
}

/** The form of an attempt's id: its run, its step, and where in the run it was. */
const ATTEMPT_ID = /^([0-9A-HJKMNP-TV-Z]{26})\.[^.]+\.\d+\.\d+\.\d+$/;

/** The run that an attempt belongs to, or null for a text that is no id of an attempt. */
export function executionOfAttempt(attemptId: string): string | null {
  const match = ATTEMPT_ID.exec(attemptId);
  return match === null ? null : match[1];
}
