import * as path from 'path';

import { type Result, err, ok } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type {
  IUserPoolAdminEngine,
  IUserPoolAdminEngineFactory,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';
import {
  ConsoleUserPoolAdminLog,
  LocalFileUserPoolAdminEngine,
  type IUserPoolAdminLog,
} from './local-file-user-pool-admin-engine';
import { LocalUserPoolStore } from './local-user-pool-store';

export interface LocalFileUserPoolAdminEngineFactoryParams {
  readonly root: string;
  readonly definitions: readonly UserPoolDefinition[];
  readonly log?: IUserPoolAdminLog;
}

/**
 * Resolves a local `LocalFileUserPoolAdminEngine` for each user pool declared
 * in the workspace under `dev/cloud/.walde/user-pools/<pool>/`. Refuses any
 * pool not declared in `definitions` with `WaldeConfigurationError`.
 */
export class LocalFileUserPoolAdminEngineFactory implements IUserPoolAdminEngineFactory {
  private readonly definitionsByName: ReadonlyMap<string, UserPoolDefinition>;
  private readonly engines = new Map<string, IUserPoolAdminEngine>();
  private readonly log: IUserPoolAdminLog;

  constructor(private readonly params: LocalFileUserPoolAdminEngineFactoryParams) {
    this.definitionsByName = new Map(
      params.definitions.map((def): [string, UserPoolDefinition] => [def.name, def]),
    );
    this.log = params.log ?? new ConsoleUserPoolAdminLog();
  }

  async engineOf(
    definition: UserPoolDefinition,
  ): Promise<Result<IUserPoolAdminEngine, WaldeError>> {
    const cached = this.engines.get(definition.name);
    if (cached !== undefined) {
      return ok(cached);
    }

    const declared = this.definitionsByName.get(definition.name);
    if (declared === undefined) {
      return err(
        new WaldeConfigurationError(
          `Local dev server has no user pool "${definition.name}". Create dev/cloud/src/user-pools/${definition.name}.ts and restart walde dev.`,
          { pool: definition.name },
        ),
      );
    }

    const poolDirectory = path.join(this.params.root, declared.name);
    const store = new LocalUserPoolStore(poolDirectory, declared);
    const engine = new LocalFileUserPoolAdminEngine({
      store,
      log: this.log,
    });
    this.engines.set(definition.name, engine);
    return ok(engine);
  }
}
