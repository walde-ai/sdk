import { Result, err, ok } from '@/std';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';

export const SITE_ENVIRONMENT_READY_POLL_INTERVAL_MS = 2_000;

export interface WaitSiteEnvironmentReadyInput {
  readonly siteId: string;
  readonly timeoutMs: number;
  readonly pollIntervalMs?: number;
}

export class WaitSiteEnvironmentReady {
  constructor(private readonly repo: SiteEnvironmentRepository) {}

  async execute(input: WaitSiteEnvironmentReadyInput): Promise<Result<SiteEnvironment, string>> {
    const startTime = Date.now();
    const pollIntervalMs = input.pollIntervalMs ?? SITE_ENVIRONMENT_READY_POLL_INTERVAL_MS;

    while (true) {
      let environment: SiteEnvironment;
      try {
        environment = await this.repo.get(input.siteId);
      } catch (error) {
        return err(error instanceof Error ? error.message : String(error));
      }

      if (environment.propagation.state === 'APPLIED') {
        return ok(environment);
      }

      if (environment.propagation.state === 'FAILED') {
        const reason = environment.propagation.error !== ''
          ? environment.propagation.error
          : 'Site environment propagation failed.';
        return err(reason);
      }

      const elapsed = Date.now() - startTime;
      if (elapsed >= input.timeoutMs) {
        return err(
          `Timed out after ${input.timeoutMs}ms waiting for site environment propagation to complete.`,
        );
      }

      const remaining = input.timeoutMs - elapsed;
      const waitMs = Math.min(pollIntervalMs, Math.max(0, remaining));
      if (waitMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      } else {
        return err(
          `Timed out after ${input.timeoutMs}ms waiting for site environment propagation to complete.`,
        );
      }
    }
  }
}
