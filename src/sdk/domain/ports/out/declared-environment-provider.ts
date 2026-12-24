import type { ITaskLogger } from '@/sdk/domain/entities/task-context';

/** What the configuration client knows of the execution in progress. */
export interface DeclaredEnvironmentScope {
  /** The names the running task declares in its `environment` member. */
  readonly declaredNames: ReadonlySet<string>;
  /** The execution's logger. */
  readonly logger: ITaskLogger;
}

/** The scope of an execution in progress, with the undeclared names it was already warned about. */
export interface ActiveDeclaredEnvironment extends DeclaredEnvironmentScope {
  readonly reportedNames: Set<string>;
}

/**
 * The entries the running task declares, for a client that is not handed the
 * task: `MakeWaldeCloud()` reads it to name a read the task does not declare.
 * It follows `ITaskContextProvider` and stays apart from it, because that
 * port is part of the package's API and a customer may implement it.
 */
export interface IDeclaredEnvironmentProvider {
  /** The scope of the execution in progress, or undefined outside one. */
  current(): ActiveDeclaredEnvironment | undefined;

  /** Run `work` with the given scope as the one of the execution in progress. */
  run<T>(scope: DeclaredEnvironmentScope, work: () => Promise<T>): Promise<T>;
}

/** The provider of a build without the Node entry: the work runs, and no scope is ever active. */
class NoDeclaredEnvironmentProvider implements IDeclaredEnvironmentProvider {
  current(): undefined {
    return undefined;
  }

  async run<T>(_scope: DeclaredEnvironmentScope, work: () => Promise<T>): Promise<T> {
    return await work();
  }
}

let activeDeclaredEnvironmentProvider: IDeclaredEnvironmentProvider = new NoDeclaredEnvironmentProvider();

export function getActiveDeclaredEnvironmentProvider(): IDeclaredEnvironmentProvider {
  return activeDeclaredEnvironmentProvider;
}

export function setActiveDeclaredEnvironmentProvider(provider: IDeclaredEnvironmentProvider): void {
  activeDeclaredEnvironmentProvider = provider;
}
