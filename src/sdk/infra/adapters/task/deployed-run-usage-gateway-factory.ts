import { runUsageNotAvailable } from '@/sdk/domain/entities/run-usage-not-available';
import type { IRunUsageGateway, IRunUsageGatewayFactory, RunUsageInvocation } from '@/sdk/domain/ports/out/run-usage-gateway';

import type { DeployedTaskAccess } from './deployed-task-access';
import { HttpRunUsageGateway } from './http-run-usage-gateway';

/** The way to the usage of runs for a deployed task. */
export class DeployedRunUsageGatewayFactory implements IRunUsageGatewayFactory {
  constructor(private readonly access: Pick<DeployedTaskAccess, 'forCalls'>) {}

  create(invocation: RunUsageInvocation): IRunUsageGateway {
    return new HttpRunUsageGateway(this.access.forCalls({ what: 'the usage of runs', notHere: runUsageNotAvailable }), invocation);
  }
}
