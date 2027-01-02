import { Future, Result, err, ok } from '@/std';
import { RUNS_OF_A_USAGE_PAGE, type RunUsage, type RunUsagePage, type RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ReadCloudRunUsage } from '@/sdk/domain/interactors/usage/read-cloud-run-usage';
import type { WaldeCloudUsageOperations } from '@/sdk/domain/ports/in/cloud-usage-operations';

/** `this.cloud().usage()`: what the agents of the account used. */
export class CloudUsageFuture implements WaldeCloudUsageOperations {
  constructor(private readonly operation: Pick<ReadCloudRunUsage, 'execute'>) {}

  runs({ fromDt, toDt, projectId = '', agentSlug = '', limit = RUNS_OF_A_USAGE_PAGE, cursor = '' }: RunUsageQuery): CloudRunUsageFuture<RunUsagePage> {
    return new CloudRunUsageFuture(async () => await this.operation.execute(async (usage) => await usage.runs({ fromDt, toDt, projectId, agentSlug, limit, cursor })));
  }

  run(runId: string): CloudRunUsageFuture<RunUsage> {
    return new CloudRunUsageFuture(async () => await this.operation.execute(async (usage) => await usage.run(runId)));
  }
}

/** One read, which is made each time it is resolved. Never mediated. */
export class CloudRunUsageFuture<TUsage> extends Future<TUsage, undefined> {
  constructor(private readonly read: () => Promise<TUsage>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<TUsage, WaldeError>> {
    try {
      return ok(await this.read());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
