import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { UserPoolConfig, UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';

/**
 * Reads and memoizes the site's public `/_walde/manifests/user-pools.json`.
 */
export interface IUserPoolManifestReader {
  read(): Promise<Result<UserPoolManifest, WaldeError>>;
  resolvePool(poolName: string | undefined): Promise<Result<UserPoolConfig, WaldeError>>;
  peekManifest(): UserPoolManifest | null;
}
