import type { STEP_CONTRACT_VERSION } from './step-contract-version';

/** Tells the message from every other event a task receives. */
export const STEP_INVOCATION_MARKER = 'workflow-step';

/** The input of a step: in the message, or behind a URL when it is larger than 65,536 bytes of JSON. */
export type StepInputV1 =
  | { readonly kind: 'inline'; readonly value: Readonly<Record<string, unknown>> }
  | { readonly kind: 'stored'; readonly url: string; readonly sha256: string; readonly bytes: number };

/** A presigned form for an output larger than 65,536 bytes. */
export interface StepOutputUploadV1 {
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
  /** What the key of the upload starts with; the rest is `<sha256>.json`. */
  readonly keyPrefix: string;
  /** ISO 8601. */
  readonly expiresAt: string;
}

/** What a callback step passes on to whoever has to answer it. Both members are secret. */
export interface StepCallbackV1 {
  /** `wct_` and 43 characters of base64url. */
  readonly token: string;
  /** The address that takes the answer, which contains the token. */
  readonly url: string;
}

/** Where the task asks for a file of the case it works on. It works while the attempt does. */
export interface StepCaseFilesV1 {
  readonly url: string;
  /** Secret: a JSON Web Token that the platform signed for this attempt. */
  readonly token: string;
}

/** What the engine sends to start one attempt of a step. */
export interface StepInvocationV1 {
  readonly apiVersion: typeof STEP_CONTRACT_VERSION;
  readonly waldeInvocation: typeof STEP_INVOCATION_MARKER;
  /** `<executionId>.<step>.<entry>.<iteration>.<attempt>`. */
  readonly attemptId: string;
  /** The attempt id without the attempt: the same across retries, and what the task reads as `event.id`. */
  readonly eventId: string;
  /** The task to run, which picks it in a shared Lambda. */
  readonly task: { readonly name: string; readonly version: number };
  readonly tenantId: string;
  readonly siteId: string;
  readonly executionId: string;
  readonly workflow: string;
  readonly workflowVersion: number;
  readonly case: { readonly id: string; readonly reference: number };
  /** The key of the step in the definition. */
  readonly step: string;
  /** The `seq` of the event that led the run into the step. */
  readonly entry: number;
  /** 0 outside a `forEach`. */
  readonly iteration: number;
  /** From 1. */
  readonly attempt: number;
  /** ISO 8601. */
  readonly scheduledAt: string;
  /** ISO 8601. After this time the engine expects no result of the attempt any more. */
  readonly deadline: string;
  /** The step's own timeout, counted from the moment the task receives this message. Null when the step has none. */
  readonly timeoutSeconds: number | null;
  /** Null for a step of another kind. An engine from before callback steps does not send it. */
  readonly callback: StepCallbackV1 | null;
  /** An engine from before the files of steps does not send it. */
  readonly caseFiles?: StepCaseFilesV1;
  readonly input: StepInputV1;
  readonly outputUpload: StepOutputUploadV1;
}
