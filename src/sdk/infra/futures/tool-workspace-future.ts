import { Future, type Result, err } from '@/std';
import type { ScaffoldTool, ScaffoldedTool } from '@/sdk/domain/interactors/workspace/scaffold-tool';

export interface ToolWorkspaceParams {
  /** The tool's PascalCase class name. */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/** Navigation future of `MakeWaldeWorkspace().tool({ name, path })`: `.scaffold()` writes the tool file. */
export class ToolWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldTool,
    private readonly params: ToolWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldToolFuture {
    return new ScaffoldToolFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .tool({ name, path }).scaffold().resolve() to scaffold a tool.');
  }
}

/** Terminal future of the scaffold: what was written, or the refusal's sentence. */
export class ScaffoldToolFuture extends Future<ScaffoldedTool, never> {
  constructor(
    private readonly interactor: ScaffoldTool,
    private readonly params: ToolWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedTool, string>> {
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}
