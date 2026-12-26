/**
 * What a job is called with for a tick or an event, and what it answers. The
 * API, the SDK and the runner of the containers each hold a copy of this file,
 * and a parity test of the SDK compares them. A kept bundle and a new platform
 * meet, so a member is only ever added.
 */
export const TRIGGER_INVOCATION_V1_API_VERSION = '2026-12-23' as const;

/** The value of `waldeInvocation`, which tells the bundle and the runner what kind of invocation it is. */
export const TRIGGER_INVOCATION_MARKER = 'trigger' as const;

export interface TriggerInvocationV1 {
  readonly waldeInvocation: typeof TRIGGER_INVOCATION_MARKER;
  readonly apiVersion: typeof TRIGGER_INVOCATION_V1_API_VERSION;
  readonly attemptId: string;
  /** The id of the container run, which every log line of the attempt carries. */
  readonly executionId: string;
  readonly kind: 'schedule' | 'event';
  /** 1 on the first attempt, and one more after each attempt that failed. */
  readonly delivery: number;
  readonly firstReceivedAt: string;
  /** When the platform stops the handler, ISO 8601. */
  readonly deadline: string;
  readonly message: {
    /** The queue that carried it. The name of a schedule derives from it. */
    readonly queueArn: string;
    readonly body: string;
    readonly messageId: string;
    /** Null for an event. */
    readonly messageGroupId: string | null;
    readonly attributes: Readonly<Record<string, string>>;
  };
}

export interface TriggerResultV1 {
  readonly apiVersion: typeof TRIGGER_INVOCATION_V1_API_VERSION;
  readonly attemptId: string;
  /** `refused` when the handler was not called: `invalid-input` or `trigger-not-declared`. */
  readonly outcome: 'succeeded' | 'failed' | 'refused';
  /** Null when the attempt succeeded. */
  readonly error: { readonly code: string; readonly message: string } | null;
}
