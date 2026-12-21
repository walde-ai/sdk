import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import {
  bindWaldeHandlerCloudFactory,
  createHandlerCloud,
  getWaldeHandlerCloudFactory,
} from '@/sdk/domain/entities/grant/handler-cloud-binding';
import type { IWaldeHandlerCloud, IWaldeHandlerCloudFactory } from '@/sdk/domain/ports/out/handler-cloud-factory';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';
import { StoreFuture } from '@/sdk/infra/futures/store-future';
import { UserPoolFuture } from '@/sdk/infra/futures/user-pool-future';

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
}

class UsersUserPool extends WaldeUserPool {}

const alwaysValid = { safeParse: (input: unknown): { success: true; data: unknown } => ({ success: true, data: input }) };

class GrantingApi extends WaldeApi<undefined, void> {
  readonly inputSchema = alwaysValid;
  readonly permissions = [LeadsStore.grant().read().write()];

  async handler(): Promise<void> {}
}

describe('WaldeHandlerCloud and the handler-cloud binding', () => {
  let savedFactory: IWaldeHandlerCloudFactory | null = null;

  beforeEach(() => {
    savedFactory = getWaldeHandlerCloudFactory();
  });

  afterEach(() => {
    bindWaldeHandlerCloudFactory(savedFactory);
  });

  it('createHandlerCloud throws the browser refusal when no factory is bound', () => {
    bindWaldeHandlerCloudFactory(null);
    const grants = WaldeGrantSet.fromPermissions([LeadsStore.grant().read()], 'GrantingApi');
    const attempt = (): unknown => createHandlerCloud(grants);
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('this.cloud() runs only inside a Cloud API handler on Node (the deployed Lambda or walde dev).');
    expect(getWaldeHandlerCloudFactory()).toBeNull();
  });

  it('this.cloud() throws the browser refusal through an unbound factory', () => {
    bindWaldeHandlerCloudFactory(null);
    const attempt = (): unknown => new GrantingApi().cloud();
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('this.cloud() runs only inside a Cloud API handler on Node');
  });

  it('a bound factory receives the grant set built from permissions', () => {
    const seen: WaldeGrantSet[] = [];
    const factory: IWaldeHandlerCloudFactory = {
      create: (grants: WaldeGrantSet): IWaldeHandlerCloud => {
        seen.push(grants);
        return { store: (): never => null as never, userPool: (): never => null as never };
      },
    };
    bindWaldeHandlerCloudFactory(factory);

    new GrantingApi().cloud();
    expect(seen).toHaveLength(1);
    expect(seen[0].handlerName).toBe('GrantingApi');
    expect(seen[0].entries()).toEqual([{ kind: 'store', name: 'leads', capabilities: ['read', 'write'] }]);
  });

  it('WaldeHandlerCloud.store and .userPool read definitions and return futures bound to the grant set', () => {
    const grants = WaldeGrantSet.fromPermissions(
      [LeadsStore.grant().read(), UsersUserPool.grant().read()],
      'GrantingApi',
    );
    const cloud = new WaldeHandlerCloud({
      grants,
      storeEngineFactory: (): never => null as never,
      userPoolAdminEngineFactory: (): never => null as never,
      filesEngineFactory: (): never => null as never, filesTargetSigner: (): never => null as never, logger: (): never => null as never,
    });

    const store = cloud.store(LeadsStore);
    expect(store).toBeInstanceOf(StoreFuture);
    expect(store.storeDefinition.name).toBe('leads');

    const pool = cloud.userPool(UsersUserPool) as unknown as UserPoolFuture<typeof UsersUserPool>;
    expect(pool).toBeInstanceOf(UserPoolFuture);
    expect(pool.userPoolDefinition.name).toBe('users');

    expect((): unknown => cloud.store(WaldeStore as typeof LeadsStore)).toThrow(WaldeConfigurationError);
    expect((): unknown => cloud.userPool(WaldeUserPool as typeof UsersUserPool)).toThrow(
      WaldeConfigurationError,
    );
  });
});
