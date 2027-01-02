import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import type { AgentTask } from '@/sdk/domain/interactors/cloud/agent-tasks';
import type { IAgentBundleLoader } from '@/sdk/domain/ports/out/agent-bundle-loader';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';

/** How many bundles load at once, each in a process of its own. */
const LOAD_CONCURRENCY = 4;

export interface CheckAgentBundlesInput {
  readonly agentTasks: readonly AgentTask[];
  readonly bundles: readonly CloudTaskBundle[];
}

/**
 * Loads the bundle of each agent's task once before the push uploads it. A
 * bundle holds the class of a connector and none of its other code, so an
 * agent that needs more of the file would not start, or would run with other
 * texts than the push read. Either stops the push.
 */
export class CheckAgentBundles {
  constructor(private readonly loader: IAgentBundleLoader) {}

  async execute({ agentTasks, bundles }: CheckAgentBundlesInput): Promise<void> {
    for (let start = 0; start < agentTasks.length; start += LOAD_CONCURRENCY) {
      const refusals = await Promise.all(agentTasks.slice(start, start + LOAD_CONCURRENCY).map(async (task) => await this.refusalOf(task, bundles)));
      // The first in the order of the project, so that a repeated push says the same.
      const refusal = refusals.find((candidate) => candidate !== null);
      if (refusal !== undefined && refusal !== null) {
        throw refusal;
      }
    }
  }

  private async refusalOf(task: AgentTask, bundles: readonly CloudTaskBundle[]): Promise<WaldeConfigurationError | null> {
    const { taskName, agent, step } = task.bundle;
    const built = bundles.find(({ name }) => name === taskName);
    if (built === undefined) {
      throw new WaldeSystemError('The push holds no bundle of an agent task', undefined, { taskName });
    }
    const load = await this.loader.load(await built.bundle.read());
    if (load.kind === 'loaded') {
      return null;
    }
    const who = `The agent "${agent.name}"${step === undefined ? '' : ` of the step "${step.name}"`}`;
    const what = load.kind === 'failed' ? 'cannot start.' : 'needs more of a connector than its class.';
    return new WaldeConfigurationError(`The cloud code cannot be pushed. ${who} ${what} ${load.reason}`, { agent: agent.name, taskName });
  }
}
