import { type Result, err, ok } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  IUserPoolAdminEngine,
  IUserPoolAdminEngineFactory,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';
import {
  CognitoUserPoolAdminEngine,
  type CognitoIdpModule,
} from './cognito-user-pool-admin-engine';
import { EnvUserPoolDirectory } from './env-user-pool-directory';

export interface CognitoUserPoolAdminEngineFactoryParams {
  readonly directory: EnvUserPoolDirectory;
  readonly moduleLoader?: () => Promise<CognitoIdpModule>;
}

/**
 * Resolves each pool through `EnvUserPoolDirectory` and caches one
 * `CognitoUserPoolAdminEngine` per pool name.
 */
export class CognitoUserPoolAdminEngineFactory implements IUserPoolAdminEngineFactory {
  private readonly engines = new Map<string, IUserPoolAdminEngine>();

  constructor(private readonly params: CognitoUserPoolAdminEngineFactoryParams) {}

  async engineOf(
    definition: UserPoolDefinition,
  ): Promise<Result<IUserPoolAdminEngine, WaldeError>> {
    const cached = this.engines.get(definition.name);
    if (cached !== undefined) {
      return ok(cached);
    }

    const entryResult = this.params.directory.resolve(definition.name);
    if (entryResult.isErr()) {
      return err(entryResult.error);
    }

    const entry = entryResult.value;
    const engine = new CognitoUserPoolAdminEngine({
      poolName: definition.name,
      userPoolId: entry.userPoolId,
      region: entry.region,
      moduleLoader: this.params.moduleLoader,
    });
    this.engines.set(definition.name, engine);
    return ok(engine);
  }
}
