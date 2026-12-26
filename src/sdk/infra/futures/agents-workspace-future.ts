import { Future, type Result, err } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type { CheckAgents, CheckAgentsParams, CheckedAgents } from '@/sdk/domain/interactors/workspace/check-agents';

export interface AgentsWorkspaceParams {
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/** What the check does beside its rules. */
export type CheckAgentsOptions = Pick<CheckAgentsParams, 'stepInput'>;

/** Navigation future of `MakeWaldeWorkspace().agents({ path })`: `.check()` applies the push's rules to the agents. */
export class AgentsWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: CheckAgents,
    private readonly params: AgentsWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  check(options: CheckAgentsOptions = {}): CheckAgentsFuture {
    return new CheckAgentsFuture(this.interactor, { ...options, targetPath: this.params.path });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    return err(new WaldeConfigurationError('Call .agents({ path }).check().resolve().'));
  }
}

/** Terminal future of the check: the agents, the profiles and the agent steps by name, or the first broken rule. */
export class CheckAgentsFuture extends Future<CheckedAgents, never> {
  constructor(
    private readonly interactor: CheckAgents,
    private readonly params: CheckAgentsParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<CheckedAgents, WaldeError>> {
    return await this.interactor.execute(this.params);
  }
}
