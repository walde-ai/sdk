import type { ConnectorToolFailureReason, TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';

/**
 * The internal contract between the platform and the Lambda of a connector's
 * tool. The API keeps a mirror of these types in
 * `packages/api/src/contracts/connector-call/v1/connector-call-v1.ts`, and a
 * parity test compares the two. A change of a member takes a new version.
 */

/** The version of both payloads. */
export const CONNECTOR_CALL_API_VERSION = '2026-12-24';

/** Tells the payload from any other event of a Lambda. */
export const CONNECTOR_CALL_SOURCE = 'walde.connector-call';

/** The most UTF-8 bytes of a result as JSON text. */
export const MAX_CONNECTOR_CALL_OUTPUT_BYTES = 1_048_576;

/** The most characters of the message of a handler's error. */
export const MAX_CONNECTOR_CALL_MESSAGE_LENGTH = 2_000;

/** What the platform sends to run one tool. */
export interface ConnectorCallInvocation {
  readonly source: typeof CONNECTOR_CALL_SOURCE;
  readonly apiVersion: string;
  /** The task to run, for a shared Lambda. */
  readonly task: string;
  readonly callId: string;
  /** Never empty: the key the handler reads as `this.context.run.callKey`. */
  readonly callKey: string;
  /** ISO 8601. */
  readonly acceptedAt: string;
  readonly run: {
    readonly id: string;
    readonly agent: string;
    readonly profile: string;
  };
  /** The JSON text of the arguments. */
  readonly arguments: string;
  /** The parameters with a limit, whose values the tool's schema may not change. */
  readonly limitedParameters: readonly string[];
}

/** One fault of the arguments. */
export interface ConnectorCallIssue {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

/** Why a tool cannot run as it is deployed: the reasons of the task runtime. */
export type ConnectorCallMisconfiguredReason = Extract<TaskExecutionOutcome<never>, { kind: 'misconfigured' }>['reason'];

/** What one call ended with. The handler ran on `succeeded` and on `failed` only. */
export type ConnectorCallOutcome =
  /** `output` is the JSON text of the result. */
  | { readonly kind: 'succeeded'; readonly output: string; readonly durationMs: number }
  /** `malformed-payload` means that the payload itself breaks this contract. */
  | {
      readonly kind: 'rejected';
      readonly reason: 'malformed-payload' | 'invalid-input' | 'changed-value';
      readonly message: string;
      readonly issues: readonly ConnectorCallIssue[];
    }
  | { readonly kind: 'misconfigured'; readonly reason: ConnectorCallMisconfiguredReason; readonly message: string }
  | { readonly kind: 'failed'; readonly reason: ConnectorToolFailureReason; readonly message: string; readonly durationMs: number };

/** What the Lambda answers. An error of the function instead of an answer means that its process died. */
export interface ConnectorCallAnswer {
  readonly apiVersion: string;
  readonly outcome: ConnectorCallOutcome;
}
