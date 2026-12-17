/**
 * The shape an error id may take: an API Gateway request id, or the
 * `invocation-<uuid>` the task runtime mints for an event without one. It
 * mirrors the platform's `TASK_ERROR_ID_PATTERN`, which a test of the API
 * pins equal to this one.
 */
export const TASK_ERROR_ID_PATTERN = /^[A-Za-z0-9+/=_.:-]{1,128}$/;

/**
 * The failure behind one cloud-code error id: the line the task runtime
 * logged when a deployed task answered `500 Internal error (error id <id>)`.
 * Absent members are sentinels, never `null`.
 */
export interface SiteTaskError {
  readonly siteId: string;
  readonly errorId: string;
  readonly taskName: string;
  readonly taskKind: string;
  /** `failed`: the handler threw; `misconfigured`: the runtime refused the task's configuration. */
  readonly outcome: 'failed' | 'misconfigured';
  /** ISO-8601 instant the line was logged at. */
  readonly occurredAt: string;
  /** `''` when misconfigured. */
  readonly errorName: string;
  readonly errorMessage: string;
  /** `''` when misconfigured. */
  readonly errorStack: string;
  /** `missing-input-schema`, `invalid-environment` or `unauthorized-trigger` when misconfigured; `''` when failed. */
  readonly reason: string;
  /** `0` when misconfigured. */
  readonly durationMs: number;
}
