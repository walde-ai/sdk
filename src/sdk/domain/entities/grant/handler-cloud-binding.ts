import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { IWaldeHandlerCloud, IWaldeHandlerCloudFactory } from '@/sdk/domain/ports/out/handler-cloud-factory';
import type { WaldeGrantSet } from './walde-grant-set';

let activeFactory: IWaldeHandlerCloudFactory | null = null;

/**
 * Package-internal composition seam that installs (or clears) the runtime
 * factory backing `WaldeApi.cloud()`. The node entry calls this at module
 * load; browser bundles leave it unbound.
 */
export function bindWaldeHandlerCloudFactory(factory: IWaldeHandlerCloudFactory | null): void {
  activeFactory = factory;
}

/**
 * Returns the currently bound factory, or null when unbound (browser bundle).
 */
export function getWaldeHandlerCloudFactory(): IWaldeHandlerCloudFactory | null {
  return activeFactory;
}

/**
 * Builds the runtime handler client for `grants`, throwing a configuration
 * error when no factory is bound (browser bundle). `task` names the task that
 * runs code which has no context of an invocation, and is absent otherwise.
 */
export function createHandlerCloud(grants: WaldeGrantSet, task?: string): IWaldeHandlerCloud {
  if (activeFactory === null) {
    throw new WaldeConfigurationError(
      'this.cloud() runs only inside a Cloud API handler on Node (the deployed Lambda or walde dev).',
      { handler: grants.handlerName },
    );
  }
  return activeFactory.create(grants, task);
}
