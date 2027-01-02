import type { WaldeCase } from '@/sdk/domain/entities/case/walde-case';

/** The case of a run, as far as a list shows it. */
export interface WaldeWorkflowRunCase extends Pick<WaldeCase, 'reference' | 'title' | 'status' | 'assignee'> {
  /** Empty when the case has none. */
  readonly statusReason: string;
}

/** Where a run is. */
export interface WaldeWorkflowRunStep {
  readonly step: string;
  /** From 0 on, and always 0 for a step that runs once. */
  readonly iteration: number;
  /** Null for a step that runs once, and for a loop that has not begun. */
  readonly iterations: number | null;
  /** Until when the run waits. Empty while it does not, and for a wait without an end. */
  readonly until: string;
}

/** A run of a workflow with its case. */
export interface WaldeWorkflowRun {
  readonly executionId: string;
  readonly workflow: string;
  /** The version the run is on, or ended on. */
  readonly version: number;
  readonly status: WaldeCase['latestExecution']['state'];
  /** How the workflow ended. `none` for a run that goes on, and for one that failed or was cancelled. */
  readonly ending: WaldeCase['latestExecution']['ending'];
  readonly case: WaldeWorkflowRunCase;
  /** Null for a run that succeeded, which has left its last step. */
  readonly current: WaldeWorkflowRunStep | null;
  readonly startedAt: string;
  /** Empty while the run goes on. */
  readonly endedAt: string;
  /** In micro-credits at the full price. Absent when no cost of the run is on record. */
  readonly cost?: number;
}

/**
 * `escalated`: the runs whose case is not resolved and waits for a person,
 * because the run failed or called for one. `finished` leaves those out.
 */
export type WaldeWorkflowRunGroup = 'escalated' | 'in-progress' | 'finished';
