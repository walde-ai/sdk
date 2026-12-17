import { Result, err, ok } from '@/std';
import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';
import { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

/** Where one cloud code deploy of a site stands. */
export class ReadCloudDeployStatus {
  constructor(private readonly repo: CloudApiDeploysRepository) {}

  async execute(input: { siteId: string; deployId: string }): Promise<Result<CloudDeployStatus, WaldeError>> {
    try {
      return ok(await this.repo.status(input));
    } catch (error) {
      return err(error instanceof WaldeError ? error : toWaldeError(error));
    }
  }
}
