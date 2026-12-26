import { Future, type Result, err } from '@/std';
import type { ScaffoldAgent, ScaffoldedAgent } from '@/sdk/domain/interactors/workspace/scaffold-agent';
import type { ScaffoldAgentProfile, ScaffoldAgentProfileParams, ScaffoldedAgentProfile } from '@/sdk/domain/interactors/workspace/scaffold-agent-profile';

export interface AgentWorkspaceParams {
  /** The agent's PascalCase class name. */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

export interface AgentProfileWorkspaceParams extends Omit<ScaffoldAgentProfileParams, 'targetPath'> {
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/** Navigation future of `MakeWaldeWorkspace().agent({ name, path })`: `.scaffold()` writes the agent file. */
export class AgentWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldAgent,
    private readonly params: AgentWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldAgentFuture {
    return new ScaffoldAgentFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .agent({ name, path }).scaffold().resolve() to scaffold an agent.');
  }
}

/** Terminal future of the scaffold: what was written, or the refusal's sentence. */
export class ScaffoldAgentFuture extends Future<ScaffoldedAgent, never> {
  constructor(
    private readonly interactor: ScaffoldAgent,
    private readonly params: AgentWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedAgent, string>> {
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}

/** Navigation future of `MakeWaldeWorkspace().agentProfile({ name, agent, model, path })`: `.scaffold()` writes the profile file. */
export class AgentProfileWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldAgentProfile,
    private readonly params: AgentProfileWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldAgentProfileFuture {
    return new ScaffoldAgentProfileFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .agentProfile({ name, agent, model, path }).scaffold().resolve() to scaffold a profile.');
  }
}

/** Terminal future of the scaffold: what was written, or the refusal's sentence. */
export class ScaffoldAgentProfileFuture extends Future<ScaffoldedAgentProfile, never> {
  constructor(
    private readonly interactor: ScaffoldAgentProfile,
    private readonly params: AgentProfileWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedAgentProfile, string>> {
    const { path, ...params } = this.params;
    return await this.interactor.execute({ ...params, targetPath: path });
  }
}
