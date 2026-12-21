import { err } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeFilesAccessError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeFilesCapability } from '@/sdk/domain/entities/files-grant';
import type { IFilesEngine, IFilesEngineFactory } from '@/sdk/domain/ports/out/files-engine';

/** What every file store operation receives: the engine factory of the site and the handler's validated grant set. */
export interface FilesOperationDependencies {
  readonly engineFactory: IFilesEngineFactory;
  readonly grants: WaldeGrantSet;
}

/**
 * The runtime access guard of the file store data plane: the handler must
 * grant the operation's capability on that exact file store class. When
 * it does not, this returns the `WaldeFilesAccessError` the operation
 * resolves to before any engine is built.
 */
export function guardFilesAccess(definition: FilesDefinition, capability: WaldeFilesCapability, grants: WaldeGrantSet): WaldeFilesAccessError | null {
  if (grants.covers(definition.filesClass, capability)) {
    return null;
  }
  return new WaldeFilesAccessError(
    `The Cloud API handler ${grants.handlerName} does not grant ${capability} on the file store "${definition.name}". Add ${definition.filesClass.name}.grant().${capability}() to its readonly permissions.`,
    {
      handler: grants.handlerName,
      fileStore: definition.name,
      fileStoreClass: definition.filesClass.name,
      capability,
      grantedCapabilities: [...grants.capabilitiesOf(definition.filesClass)],
    },
  );
}

/** Guard, then build the site's engine. */
export async function resolveFilesEngine(
  dependencies: FilesOperationDependencies,
  definition: FilesDefinition,
  capability: WaldeFilesCapability,
): Promise<Result<IFilesEngine, WaldeError>> {
  const refused = guardFilesAccess(definition, capability, dependencies.grants);
  if (refused !== null) {
    return err(refused);
  }
  return await dependencies.engineFactory.engine();
}
