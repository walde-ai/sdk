import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';

/**
 * The context a tool reads through `this.context`. It is a slot of its own
 * beside the one of the task context, so a tool that runs inside an agent's
 * task reads its own run and never the task that hosts it. The Node entry
 * installs the implementation, as it does for the task context.
 */
export interface IToolContextProvider {
  /** The context of the call in progress, or undefined outside one. */
  current(): WaldeToolContext | undefined;

  /** Runs `work` with the given context as the one of the call in progress. */
  run<T>(context: WaldeToolContext, work: () => Promise<T>): Promise<T>;
}

class NoToolContextProvider implements IToolContextProvider {
  current(): undefined {
    return undefined;
  }

  async run<T>(_context: WaldeToolContext, _work: () => Promise<T>): Promise<T> {
    throw new Error('No tool context provider is installed. Run the tool through its runtime (the Node entry of the SDK).');
  }
}

let activeToolContextProvider: IToolContextProvider = new NoToolContextProvider();

export function getActiveToolContextProvider(): IToolContextProvider {
  return activeToolContextProvider;
}

export function setActiveToolContextProvider(provider: IToolContextProvider): void {
  activeToolContextProvider = provider;
}
