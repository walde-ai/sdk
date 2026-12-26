import type { WaldeWorkflowStep } from './walde-step';
import type { WorkflowConditionCallback } from './workflow-condition';

/** The brand of a transition, a registered symbol: any copy of the SDK recognizes it. */
export const WORKFLOW_TRANSITION_BRAND: unique symbol = Symbol.for('walde.workflow.transition');

/** What ended the step a row leaves. */
export type WaldeTransitionOutcome = 'success' | 'failure' | 'timeout';

/** Every outcome, in the order a definition lists the rows of a step. */
export const WALDE_TRANSITION_OUTCOMES: readonly WaldeTransitionOutcome[] = Object.freeze(['success', 'failure', 'timeout'] as const);

/** Where a transition leads. */
export type WaldeTransitionTarget =
  | { readonly kind: 'step'; readonly step: WaldeWorkflowStep }
  | { readonly kind: 'end' }
  /** The end of the run whose case a person takes over. */
  | { readonly kind: 'escalate'; readonly reason: string };

/** The key of the state's type. Nothing writes it: it ties a row to the state its condition reads. */
declare const TRANSITION_STATE: unique symbol;

/** One entry of what `transitions` returns: the start, a row of the table, or a row for every step that has none of its own. */
// A row without a condition fits a workflow of every state, which only `any` says.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface WaldeTransition<TState = any> {
  readonly [WORKFLOW_TRANSITION_BRAND]: true;
  readonly [TRANSITION_STATE]?: TState;
  readonly kind: 'start' | 'row' | 'any-row';
  /** What must have ended the steps the row leaves. Null for the start. */
  readonly on: WaldeTransitionOutcome | null;
  /** The steps the row leaves; empty for the start and for a row of `fromAny`. */
  readonly from: readonly WaldeWorkflowStep[];
  readonly target: WaldeTransitionTarget;
  /** The callback of `when`; null for the start and for the row taken when no other one matches. */
  readonly condition: WorkflowConditionCallback<TState> | null;
}

/** A row that has no condition yet. It is complete as it is: without `when` it is taken when no row before it matches. */
export interface WaldeTransitionRow extends WaldeTransition {
  /**
   * Takes the row only when the condition holds. The callback runs at the
   * push and never when the workflow does. Its state is typed when
   * `transitions` declares that it returns `readonly WaldeTransition<State>[]`.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  when<TState = any>(condition: WorkflowConditionCallback<TState>): WaldeTransition<TState>;
}

/** The places a row can lead to. */
export interface WaldeTransitionTargets {
  to(step: WaldeWorkflowStep): WaldeTransitionRow;
  /** Ends the run. Its case is resolved. */
  toEnd(): WaldeTransitionRow;
  /**
   * Ends the run and hands its case to a person, who reads the reason. The
   * reason is a fixed text, one line of 1 to 500 characters. A workflow that
   * goes on once a person has answered does not end here.
   */
  toEscalate(reason: string): WaldeTransitionRow;
}

/** The steps a row leaves, waiting for where it leads. */
export interface WaldeTransitionOrigin extends WaldeTransitionTargets {
  /**
   * Where the run goes when a step has failed and is not tried again. The
   * next step reads the state from before the failed one and does not get the
   * error, which is in the case. Without such a row the run fails and its
   * case goes to a person.
   */
  onFailure(): WaldeTransitionTargets;
  /** Where the run goes when the last attempt of a step has timed out. Without such a row the rows of `onFailure()` apply. */
  onTimeout(): WaldeTransitionTargets;
}

/** Every step that has no `onFailure()` row of its own. */
export interface WaldeAnyStepOrigin {
  /**
   * Where the run goes when one of these steps has failed and is not tried
   * again. The rows do not apply to the steps they lead to, nor to those that
   * only such a row reaches: a failure in there fails the run, and its case
   * goes to a person.
   */
  onFailure(): WaldeTransitionTargets;
}

export interface WaldeTransitionBuilder {
  /** The step a run begins with. A workflow has exactly one start. */
  start(step: WaldeWorkflowStep): WaldeTransition;
  /** A row that leaves each of these steps when it has succeeded. The rows of one step are read in order. */
  from(...steps: readonly [WaldeWorkflowStep, ...WaldeWorkflowStep[]]): WaldeTransitionOrigin;
  /** Rows for the failure of every step that has no such row of its own. */
  fromAny(): WaldeAnyStepOrigin;
}

/** What a row leaves, before it says where it leads. */
type RowOrigin = Pick<WaldeTransition, 'from'> & { readonly kind: 'row' | 'any-row'; readonly on: WaldeTransitionOutcome };

function transitionOf<TState>(members: Pick<WaldeTransition<TState>, 'kind' | 'on' | 'from' | 'target' | 'condition'>): WaldeTransition<TState> {
  return {
    [WORKFLOW_TRANSITION_BRAND]: true,
    ...members,
    from: Object.freeze([...members.from]),
    target: Object.freeze(members.target),
  };
}

function rowOf(origin: RowOrigin, target: WaldeTransitionTarget): WaldeTransitionRow {
  return Object.freeze({
    ...transitionOf({ ...origin, target, condition: null }),
    when: <TState>(condition: WorkflowConditionCallback<TState>) => Object.freeze(transitionOf<TState>({ ...origin, target, condition })),
  });
}

function targetsOf(origin: RowOrigin): WaldeTransitionTargets {
  return Object.freeze({
    to: (step: WaldeWorkflowStep) => rowOf(origin, { kind: 'step', step }),
    toEnd: () => rowOf(origin, { kind: 'end' }),
    toEscalate: (reason: string) => rowOf(origin, { kind: 'escalate', reason }),
  });
}

function originOf(from: readonly WaldeWorkflowStep[]): WaldeTransitionOrigin {
  const targetsOn = (on: WaldeTransitionOutcome): WaldeTransitionTargets => targetsOf({ kind: 'row', on, from });
  return Object.freeze({ ...targetsOn('success'), onFailure: () => targetsOn('failure'), onTimeout: () => targetsOn('timeout') });
}

/**
 * Authoring helpers for the `transitions` of a workflow. Every value is
 * frozen plain data. They accept what they are given: the push says which row
 * names a step the workflow does not have.
 */
export const WaldeTransition: WaldeTransitionBuilder = Object.freeze({
  start: (step: WaldeWorkflowStep) => Object.freeze(transitionOf({ kind: 'start', on: null, from: [], target: { kind: 'step', step }, condition: null })),
  from: (...from: readonly WaldeWorkflowStep[]) => originOf(from),
  fromAny: () => Object.freeze({ onFailure: () => targetsOf({ kind: 'any-row', on: 'failure', from: [] }) }),
});

/** Whether a value was built by `WaldeTransition`, of this copy of the SDK or of another. */
export function isWaldeTransition(value: unknown): value is WaldeTransition {
  return typeof value === 'object' && value !== null
    && (value as Record<symbol, unknown>)[WORKFLOW_TRANSITION_BRAND] === true;
}
