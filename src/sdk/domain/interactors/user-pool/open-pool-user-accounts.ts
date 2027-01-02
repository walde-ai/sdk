import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { ISiteUserAccounts, ISiteUserAccountsFactory } from '@/sdk/domain/ports/out/site-user-accounts';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';

import { guardUserPoolAccess } from './guard-user-pool-access';
import { normalizeEngineIdentity } from './map-raw-pool-user';

export interface OpenPoolUserAccountsDependencies {
  readonly grants: WaldeGrantSet;
  readonly accountsFactory: () => ISiteUserAccountsFactory;
  /** The name of the task whose code runs right now. It throws outside an invocation. */
  readonly runningTask: () => string;
}

export interface OpenPoolUserAccountsInput {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

/** Opens the linked accounts of a pool user for a handler. The grant is checked here too, because the push does not check the types of a project. */
export class OpenPoolUserAccounts {
  constructor(private readonly dependencies: OpenPoolUserAccountsDependencies) {}

  /** @throws WaldeUserPoolAccessError */
  execute({ definition, identity }: OpenPoolUserAccountsInput): ISiteUserAccounts {
    const { accountsFactory, grants, runningTask } = this.dependencies;
    const refused = guardUserPoolAccess({ definition, operation: 'linkedAccounts', grants, requiresReadForIdLookup: false });
    if (refused !== null) {
      throw refused;
    }
    return accountsFactory().create({ task: runningTask(), pool: definition.name, user: normalizeEngineIdentity(identity) });
  }
}
