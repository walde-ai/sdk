import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import { HttpApiInvocationAdapter } from './http-api-invocation-adapter';
import type { HttpApiInvocationAdapterOptions } from './http-api-invocation-adapter';

/**
 * The registry a deployed or locally served Task is routed through. It holds
 * the `http-api` adapter alone: HTTP is the only trigger the production
 * surface accepts. A new trigger joins here, beside its adapter and its
 * reconciler. The options reach the HTTP adapter: only `walde dev` exposes
 * error details.
 */
export class DefaultInvocationAdapterRegistryFactory {
  create(options: HttpApiInvocationAdapterOptions = {}): InvocationAdapterRegistry {
    return new InvocationAdapterRegistry([new HttpApiInvocationAdapter(options)]);
  }
}
