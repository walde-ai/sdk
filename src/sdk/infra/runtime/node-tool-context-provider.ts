import { AsyncLocalStorage } from 'node:async_hooks';

import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import {
  type IToolContextProvider,
  setActiveToolContextProvider,
} from '@/sdk/domain/ports/out/tool-context-provider';

/** Holds the context of the running tool call in asynchronous local storage, apart from the task's. */
export class NodeToolContextProvider implements IToolContextProvider {
  private readonly storage = new AsyncLocalStorage<WaldeToolContext>();

  current(): WaldeToolContext | undefined {
    return this.storage.getStore();
  }

  async run<T>(context: WaldeToolContext, work: () => Promise<T>): Promise<T> {
    return await this.storage.run(context, work);
  }
}

/** The one provider the package shares; loading this module installs it as the active one. */
export const nodeToolContextProvider: IToolContextProvider = new NodeToolContextProvider();

setActiveToolContextProvider(nodeToolContextProvider);
