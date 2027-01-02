import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { OpenPoolUserAccounts } from '@/sdk/domain/interactors/user-pool/open-pool-user-accounts';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';

/**
 * Dependencies shared by every user-pool backend future: a lazy resolver for
 * the active admin engine factory, the handler's validated grant set, and the
 * way to the accounts that are linked to a user.
 */
export interface UserPoolFutureDependencies {
  readonly engineFactory: () => IUserPoolAdminEngineFactory;
  readonly grants: WaldeGrantSet;
  readonly openAccounts: Pick<OpenPoolUserAccounts, 'execute'>;
}
