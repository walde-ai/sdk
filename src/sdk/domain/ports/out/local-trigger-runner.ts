import type { TriggerRunDocument } from '@/sdk/domain/entities/trigger-run';

/** What a run of a local trigger names: the task, its trigger, the input that replaces the schedule's static input, and the dev server's port. */
export interface LocalTriggerRunRequest {
  readonly taskName: string;
  readonly triggerId: string;
  /** The input delivered in place of the schedule's static input; absent when the schedule's own is delivered. */
  readonly data?: unknown;
  /** The port `walde dev` serves the trigger route on. */
  readonly port: number;
}

/**
 * The port a local trigger is delivered through: `walde dev`'s route
 * `POST /_walde/dev/triggers/<task>/<triggerId>`. Throws
 * `WaldeConfigurationError` when no dev server listens on the port, and
 * `WaldeValidationError` when the workspace declares neither the task nor
 * the trigger, with a message that names what it does declare.
 */
export interface ILocalTriggerRunner {
  run(request: LocalTriggerRunRequest): Promise<TriggerRunDocument>;
}
