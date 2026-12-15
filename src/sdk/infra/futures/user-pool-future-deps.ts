import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';

/**
 * Dependencies shared by every user-pool backend future: a lazy resolver for
 * the active admin engine factory and the handler's validated grant set.
 */
export interface UserPoolFutureDependencies {
  readonly engineFactory: () => IUserPoolAdminEngineFactory;
  readonly grants: WaldeGrantSet;
}
