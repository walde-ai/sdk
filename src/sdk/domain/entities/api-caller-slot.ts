import type { Option } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeUser } from './auth/walde-user';

/**
 * Runtime state held in the per-request caller context while a Cloud API
 * handler executes.
 */
export type ApiCallerState =
  | { readonly kind: 'public'; readonly apiClassName: string }
  | { readonly kind: 'optional'; readonly user: Option<WaldeUser<string>> }
  | { readonly kind: 'authenticated'; readonly user: WaldeUser<string> };

export type ApiCallerReader = () => ApiCallerState | null;

let activeReader: ApiCallerReader | null = null;

/**
 * Package-internal composition seam registering the reader backing
 * `WaldeApi.user()`. `NodeApiCallerContext` registers itself when the Node
 * entry loads; browser bundles leave the slot unbound.
 */
export function bindApiCallerReader(reader: ApiCallerReader | null): void {
  activeReader = reader;
}

export function getApiCallerReader(): ApiCallerReader | null {
  return activeReader;
}

/**
 * Reads the active caller inside a running Cloud API handler, throwing
 * `WaldeConfigurationError` when invoked outside a request or inside a public
 * handler.
 */
export function readActiveApiCaller(handlerClassName: string): unknown {
  if (activeReader === null) {
    throw new WaldeConfigurationError(
      'this.user() is available only inside handler() while a Cloud API request runs.',
      { handler: handlerClassName },
    );
  }
  const state = activeReader();
  if (state === null) {
    throw new WaldeConfigurationError(
      'this.user() is available only inside handler() while a Cloud API request runs.',
      { handler: handlerClassName },
    );
  }
  if (state.kind === 'public') {
    const name = state.apiClassName || handlerClassName;
    throw new WaldeConfigurationError(
      `The Cloud API ${name} is public, so it has no signed-in user. Remove the read of this.user() or declare a rule other than WaldeAuth.public().`,
      { handler: name },
    );
  }
  if (state.kind === 'optional') {
    return state.user;
  }
  if (state.kind === 'authenticated') {
    return state.user;
  }
  throw new WaldeConfigurationError(
    `Unexpected API caller state for Cloud API ${handlerClassName}.`,
    { handler: handlerClassName },
  );
}
