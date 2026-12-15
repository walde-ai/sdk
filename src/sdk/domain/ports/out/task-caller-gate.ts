import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';

/** An outcome the gate answers instead of running the Task. */
export type TaskCallerRefusal = Extract<
  TaskExecutionOutcome<never>,
  { kind: 'unauthenticated' } | { kind: 'forbidden' } | { kind: 'misconfigured' } | { kind: 'failed' }
>;

/**
 * What the gate decided for one invocation: run the Task inside the caller's
 * scope, so `this.user()` answers the verified caller, or answer a refusal.
 * `logFields` are added to every later line of the invocation.
 */
export type TaskCallerAdmission =
  | {
      readonly kind: 'admitted';
      readonly logFields: Readonly<Record<string, unknown>>;
      run<T>(work: () => Promise<T>): Promise<T>;
    }
  | {
      readonly kind: 'refused';
      readonly logFields: Readonly<Record<string, unknown>>;
      readonly outcome: TaskCallerRefusal;
    };

export interface TaskCallerGateInput {
  /** The raw event, as the transport delivered it. */
  readonly rawEvent: unknown;
  /** The trigger kind of the adapter that matched the event. */
  readonly triggerKind: string;
  /** The Task instance, duck-typed: the gate reads its `auth`. */
  readonly task: unknown;
  /** The name the Task is deployed under. */
  readonly taskName: string;
}

/**
 * The step of the task runtime that decides who is calling. It runs before
 * the input is decoded, so a caller that may not run the Task learns nothing
 * about its input contract. The production gate verifies the bearer token of
 * an HTTP call against the project's user pools and the API's `auth` rule; a
 * Task that no caller starts is admitted without one.
 */
export interface ITaskCallerGate {
  admit(input: TaskCallerGateInput): Promise<TaskCallerAdmission>;
}

/** The gate that admits every invocation with no caller: for tests and Tasks no caller starts. */
export const OPEN_TASK_CALLER_GATE: ITaskCallerGate = Object.freeze({
  admit: async (): Promise<TaskCallerAdmission> =>
    Object.freeze({
      kind: 'admitted' as const,
      logFields: Object.freeze({}),
      run: <T>(work: () => Promise<T>): Promise<T> => work(),
    }),
});
