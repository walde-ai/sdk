import { AsyncLocalStorage } from 'node:async_hooks';

import {
  setActiveDeclaredEnvironmentProvider,
  type ActiveDeclaredEnvironment,
  type DeclaredEnvironmentScope,
  type IDeclaredEnvironmentProvider,
} from '@/sdk/domain/ports/out/declared-environment-provider';

/**
 * The provider of the Lambda runtime and of `walde dev`: asynchronous local
 * storage keeps the scope of each execution apart, so two that overlap in one
 * process each see their own task's entries.
 */
export class NodeDeclaredEnvironmentProvider implements IDeclaredEnvironmentProvider {
  private readonly storage = new AsyncLocalStorage<ActiveDeclaredEnvironment>();

  current(): ActiveDeclaredEnvironment | undefined {
    return this.storage.getStore();
  }

  async run<T>(scope: DeclaredEnvironmentScope, work: () => Promise<T>): Promise<T> {
    return await this.storage.run({ ...scope, reportedNames: new Set<string>() }, work);
  }
}

/** The one provider the package shares; loading this module installs it as the active one, as the task context provider does. */
export const nodeDeclaredEnvironmentProvider: IDeclaredEnvironmentProvider = new NodeDeclaredEnvironmentProvider();

setActiveDeclaredEnvironmentProvider(nodeDeclaredEnvironmentProvider);
