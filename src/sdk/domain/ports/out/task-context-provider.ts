import type { TaskContext } from '@/sdk/domain/entities/task-context';
import type { BaseTriggerSource } from '@/sdk/domain/entities/task-invocation';

/**
 * The context a Task reads through `this.context`. A Task is browser-safe
 * domain code, so it reaches the provider through this module instead of
 * importing the Node implementation: the Node entry installs
 * `NodeTaskContextProvider` (asynchronous local storage) as the active one.
 *
 * Outside an invocation — construction, a script, a unit test that calls the
 * handler directly — no context exists, and reading it throws.
 */
export interface ITaskContextProvider {
  /** The context of the invocation in progress, or undefined outside one. */
  current(): TaskContext<BaseTriggerSource<string, unknown>> | undefined;

  /** Run `work` with the given context as the one of the invocation in progress. */
  run<TContext extends TaskContext<BaseTriggerSource<string, unknown>>, T>(
    context: TContext,
    work: () => Promise<T>,
  ): Promise<T>;
}

class NoTaskContextProvider implements ITaskContextProvider {
  current(): undefined {
    return undefined;
  }

  async run<TContext extends TaskContext<BaseTriggerSource<string, unknown>>, T>(
    _context: TContext,
    _work: () => Promise<T>,
  ): Promise<T> {
    throw new Error('No task context provider is installed. Run the Task through its runtime (the Node entry of the SDK).');
  }
}

let activeTaskContextProvider: ITaskContextProvider = new NoTaskContextProvider();

export function getActiveTaskContextProvider(): ITaskContextProvider {
  return activeTaskContextProvider;
}

export function setActiveTaskContextProvider(provider: ITaskContextProvider): void {
  activeTaskContextProvider = provider;
}
