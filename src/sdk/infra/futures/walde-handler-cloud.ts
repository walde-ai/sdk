import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import type { WaldeUserPoolOperations } from '@/sdk/domain/ports/in/user-pool-operations';
import type { IWaldeHandlerCloud } from '@/sdk/domain/ports/out/handler-cloud-factory';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { StoreFuture } from './store-future';
import { UserPoolFuture } from './user-pool-future';

/**
 * Runtime client behind `WaldeApi.cloud()`, bound to one handler's validated
 * `WaldeGrantSet` and the active store and user-pool admin engine factories.
 */
export class WaldeHandlerCloud implements IWaldeHandlerCloud {
  constructor(
    private readonly grants: WaldeGrantSet,
    private readonly storeEngineFactoryResolver: () => IStoreEngineFactory,
    private readonly userPoolAdminEngineFactoryResolver: () => IUserPoolAdminEngineFactory,
  ) {}

  store<TStoreClass extends WaldeStoreClass>(storeClass: TStoreClass): StoreFuture<TStoreClass> {
    const definition = new StoreDefinitionReader().fromClass(storeClass);
    return new StoreFuture<TStoreClass>({
      definition,
      engineFactory: this.storeEngineFactoryResolver,
      grants: this.grants,
    });
  }

  userPool<TPoolClass extends WaldeUserPoolClass>(
    poolClass: TPoolClass,
  ): WaldeUserPoolOperations<TPoolClass> {
    const definition = new UserPoolDefinitionReader().fromClass(poolClass);
    return new UserPoolFuture<TPoolClass>({
      definition,
      engineFactory: this.userPoolAdminEngineFactoryResolver,
      grants: this.grants,
    }) as unknown as WaldeUserPoolOperations<TPoolClass>;
  }
}
