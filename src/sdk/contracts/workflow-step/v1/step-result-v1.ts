import type { STEP_CONTRACT_VERSION } from './step-contract-version';

/** The output of a step: in the message, or uploaded when it is larger than 65,536 bytes of JSON. */
export type StepOutputV1 =
  | { readonly kind: 'inline'; readonly value: unknown }
  | { readonly kind: 'stored'; readonly sha256: string; readonly bytes: number };

export interface StepErrorV1 {
  readonly code: string;
  /** At most 2,000 characters. */
  readonly message: string;
}

/** Where the task ran: the name of the Lambda, or of the container. */
export interface StepRuntimeV1 {
  readonly kind: 'lambda' | 'container';
  readonly name: string;
}

/** Where the log of the attempt is. */
export interface StepLogsV1 {
  readonly group: string;
  readonly stream: string;
  readonly requestId: string;
}

/** What the step posts to its case. */
export type StepPostV1 =
  | { readonly kind: 'comment'; readonly commentKind: 'note' | 'decision' | 'problem'; readonly text: string }
  | { readonly kind: 'title'; readonly title: string }
  | { readonly kind: 'category'; readonly category: string }
  | { readonly kind: 'tag'; readonly key: string; readonly value: string }
  /** A file that the step uploaded for its case before it answered. */
  | { readonly kind: 'file'; readonly fileId: string; readonly name: string };

/** A post that the task itself dropped, because it breaks a rule. */
export interface DroppedStepPostV1 {
  readonly kind: StepPostV1['kind'];
  /** Such as `case/invalid-comment`. */
  readonly code: string;
  /** At most 300 characters. */
  readonly message: string;
}

interface StepResultMembersV1 {
  readonly apiVersion: typeof STEP_CONTRACT_VERSION;
  /** The one of the invocation. */
  readonly attemptId: string;
  /** What the handler posted, in that order: at most 20 posts, 10 of them files, and 32,768 bytes of JSON together. Empty when it did not run. */
  readonly posts: readonly StepPostV1[];
  /** At most 20. An SDK from before the posts leaves the member out. */
  readonly droppedPosts?: readonly DroppedStepPostV1[];
  /** When the handler began, ISO 8601 in UTC with milliseconds, or null when it did not run. */
  readonly startedAt: string | null;
  /** When the handler, or the attempt to run it, ended, in the same form. */
  readonly endedAt: string;
  readonly runtime: StepRuntimeV1;
  readonly logs: StepLogsV1;
}

/** What a task answers to a `StepInvocationV1`, over any transport. */
export type StepResultV1 = StepResultMembersV1 & (
  | { readonly outcome: 'succeeded'; readonly output: StepOutputV1; readonly error: null }
  | { readonly outcome: 'failed'; readonly output: null; readonly error: StepErrorV1 }
);
