import { AsyncLocalStorage } from 'node:async_hooks';

import type { TaskContext } from '@/sdk/domain/entities/task-context';
import type { BaseTriggerSource } from '@/sdk/domain/entities/task-invocation';
import {
  ITaskContextProvider,
  setActiveTaskContextProvider,
} from '@/sdk/domain/ports/out/task-context-provider';

/**
 * The context provider of the Lambda runtime and of `walde dev`: Node's
 * asynchronous local storage holds the context of the invocation that is
 * running, so `this.context` read anywhere inside `handler` — awaited across
 * whatever it awaits — finds it, and nothing outside an invocation does.
 */
export class NodeTaskContextProvider implements ITaskContextProvider {
  private readonly storage: AsyncLocalStorage<TaskContext<BaseTriggerSource<string, unknown>>>;

  constructor() {
    this.storage = new AsyncLocalStorage<TaskContext<BaseTriggerSource<string, unknown>>>();
  }

  current(): TaskContext<BaseTriggerSource<string, unknown>> | undefined {
    return this.storage.getStore();
  }

  async run<TContext extends TaskContext<BaseTriggerSource<string, unknown>>, T>(
    context: TContext,
    work: () => Promise<T>,
  ): Promise<T> {
    return await this.storage.run(context, work);
  }
}

/**
 * The one provider the package shares: the task runtime binds each
 * invocation inside it and every `this.context` read goes through it. A
 * bundled copy of the SDK holds one module, so the two always meet. Loading
 * the Node provider installs it as the active one, the way the Node entry
 * installs the Lambda configuration source.
 */
export const nodeTaskContextProvider: ITaskContextProvider = new NodeTaskContextProvider();

setActiveTaskContextProvider(nodeTaskContextProvider);
