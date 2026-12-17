import { Result, err, ok } from '@/std';
import type { CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';
import { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

/** The latest cloud code deploys of a site, newest first. */
export class ListCloudDeploys {
  constructor(private readonly repo: CloudApiDeploysRepository) {}

  async execute(input: { siteId: string; limit: number }): Promise<Result<CloudDeploySummary[], WaldeError>> {
    try {
      return ok(await this.repo.list(input));
    } catch (error) {
      return err(error instanceof WaldeError ? error : toWaldeError(error));
    }
  }
}
