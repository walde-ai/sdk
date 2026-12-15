import type { ApiCallerState } from '@/sdk/domain/entities/api-caller-slot';

/**
 * Ambient per-request caller context backing `WaldeApi.user()`.
 */
export interface IApiCallerContext {
  run<T>(state: ApiCallerState, fn: () => Promise<T>): Promise<T>;
  current(): ApiCallerState | null;
}
