import { WaldeError } from './walde-error';

/**
 * How a cloud code deploy ended without applying the push:
 * - `refused`: the platform refused it (a plan refusal, or `deploy/busy`);
 *   nothing of the push was applied;
 * - `failed`: a phase of the deploy failed;
 * - `unknown`: the push could not learn the outcome (no outcome within the
 *   wait, or the status could not be read).
 */
export type WaldeCloudDeployOutcome = 'refused' | 'failed' | 'unknown';

export interface WaldeCloudDeployErrorDetails {
  readonly outcome: WaldeCloudDeployOutcome;
  readonly deployId: string;
  readonly stage?: string;
  readonly reason?: string;
  readonly storeName?: string;
  readonly userPoolName?: string;
}

/**
 * A cloud code push whose deploy did not apply it. The message is the
 * sentence a person reads: what happened, and the platform's own message,
 * which names what to do.
 */
export class WaldeCloudDeployError extends WaldeError {
  public readonly outcome: WaldeCloudDeployOutcome;
  public readonly deployId: string;
  public readonly stage: string | undefined;
  public readonly reason: string | undefined;

  constructor(message: string, details: WaldeCloudDeployErrorDetails) {
    super(message, { ...details });
    this.name = 'WaldeCloudDeployError';
    this.outcome = details.outcome;
    this.deployId = details.deployId;
    this.stage = details.stage;
    this.reason = details.reason;
  }
}
