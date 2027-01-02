import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeUsage } from '@/sdk/domain/entities/grant/walde-usage-grant';
import { WaldeRunUsageAccessError } from '@/sdk/domain/errors';
import type { IRunUsageGateway, IRunUsageGatewayFactory, RunUsageInvocation } from '@/sdk/domain/ports/out/run-usage-gateway';

export interface ReadCloudRunUsageDependencies {
  readonly grants: WaldeGrantSet;
  readonly gateways: () => IRunUsageGatewayFactory;
  /** It throws outside an invocation. */
  readonly invocation: () => RunUsageInvocation;
}

/** Reads the usage of runs for a handler. The grant is checked here too, because the push does not check the types of a project. */
export class ReadCloudRunUsage {
  constructor(private readonly dependencies: ReadCloudRunUsageDependencies) {}

  async execute<TUsage>(read: (usage: IRunUsageGateway) => Promise<TUsage>): Promise<TUsage> {
    const { grants, gateways, invocation } = this.dependencies;
    if (!grants.covers(WaldeUsage, 'read')) {
      const { handlerName: handler } = grants;
      throw new WaldeRunUsageAccessError(`The handler ${handler} may not read the usage of runs. Add WaldeUsage.grant().read() to its readonly permissions.`, { handler });
    }
    return await read(gateways().create(invocation()));
  }
}
