import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';
import { WaldeCloudDeployError } from '@/sdk/domain/errors/walde-cloud-deploy-error';
import type { ICloudApiDeployStatusReader } from '@/sdk/domain/ports/out/cloud-api-deploy-status-reader';

/** How often the push reads the deploy's status. */
export const CLOUD_DEPLOY_POLL_INTERVAL_MS = 2_000;
/**
 * How long the push waits for an outcome: the deploy's durable execution
 * timeout (20 minutes), which covers its wait for the site's lease. A deploy
 * that runs out of time records it about two minutes earlier.
 */
export const CLOUD_DEPLOY_OUTCOME_TIMEOUT_MS = 1_200_000;
/** Consecutive status reads that may fail before the push gives up. */
export const CLOUD_DEPLOY_STATUS_READ_ATTEMPTS = 3;

export interface AwaitCloudDeployOutcomeOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * `AwaitCloudDeployOutcome` waits for the terminal outcome of one cloud code
 * deploy, reading its status right away (a local platform deploys before the
 * trigger answers) and then every two seconds. It returns on `completed`, and
 * on `unconfirmed` (a platform without the status route: the caller warns that
 * the outcome cannot be confirmed), and throws a `WaldeCloudDeployError` on `refused` or `failed`, carrying the
 * platform's message, and when no outcome arrives within the wait or the
 * status cannot be read: a push never reports success for a deploy that did
 * not apply it.
 */
export class AwaitCloudDeployOutcome {
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(
    private readonly statusReader: ICloudApiDeployStatusReader,
    options: AwaitCloudDeployOutcomeOptions = {},
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? CLOUD_DEPLOY_POLL_INTERVAL_MS;
    this.timeoutMs = options.timeoutMs ?? CLOUD_DEPLOY_OUTCOME_TIMEOUT_MS;
    this.sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? (() => Date.now());
  }

  async execute(input: { siteId: string; deployId: string }): Promise<CloudDeployStatus> {
    const deadline = this.now() + this.timeoutMs;
    let failedReads = 0;
    while (true) {
      let status: CloudDeployStatus | null = null;
      try {
        status = await this.statusReader.read(input);
        failedReads = 0;
      } catch (error) {
        failedReads += 1;
        if (failedReads >= CLOUD_DEPLOY_STATUS_READ_ATTEMPTS) {
          const cause = error instanceof Error ? error.message : String(error);
          throw new WaldeCloudDeployError(
            `Could not read the outcome of the cloud code deploy ${input.deployId}: ${cause}. The push may or may not have been applied.`,
            { outcome: 'unknown', deployId: input.deployId },
          );
        }
      }

      if (status !== null && status.state !== 'pending') {
        if (status.state === 'completed' || status.state === 'unconfirmed') {
          return status;
        }
        throw this.errorOf(status);
      }

      const remaining = deadline - this.now();
      if (remaining <= 0) {
        throw new WaldeCloudDeployError(
          `The cloud code deploy ${input.deployId} reported no outcome within ${Math.round(this.timeoutMs / 60_000)} minutes. The push may or may not have been applied; push again to be sure.`,
          { outcome: 'unknown', deployId: input.deployId },
        );
      }
      await this.sleep(Math.min(this.pollIntervalMs, remaining));
    }
  }

  private errorOf(status: CloudDeployStatus): WaldeCloudDeployError {
    const platformMessage = status.message ?? 'The platform gave no reason.';
    const details = {
      deployId: status.deployId,
      ...(status.stage !== undefined ? { stage: status.stage } : {}),
      ...(status.reason !== undefined ? { reason: status.reason } : {}),
      ...(status.storeName !== undefined ? { storeName: status.storeName } : {}),
      ...(status.userPoolName !== undefined ? { userPoolName: status.userPoolName } : {}),
    };
    if (status.state === 'refused') {
      return new WaldeCloudDeployError(
        `The platform refused the cloud code deploy, so nothing in this push was applied. ${platformMessage}`,
        { outcome: 'refused', ...details },
      );
    }
    return new WaldeCloudDeployError(
      `The cloud code deploy failed${status.stage !== undefined ? ` during ${status.stage}` : ''}. ${platformMessage}`,
      { outcome: 'failed', ...details },
    );
  }
}
