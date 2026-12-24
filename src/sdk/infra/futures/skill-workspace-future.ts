import { Future, type Result, err } from '@/std';
import type { ScaffoldSkill, ScaffoldedSkill } from '@/sdk/domain/interactors/workspace/scaffold-skill';

export interface SkillWorkspaceParams {
  /** The skill's PascalCase class name. */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/** Navigation future of `MakeWaldeWorkspace().skill({ name, path })`: `.scaffold()` writes the class and its `SKILL.md`. */
export class SkillWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldSkill,
    private readonly params: SkillWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldSkillFuture {
    return new ScaffoldSkillFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .skill({ name, path }).scaffold().resolve() to scaffold a skill.');
  }
}

/** Terminal future of the scaffold: what was written, or the refusal's sentence. */
export class ScaffoldSkillFuture extends Future<ScaffoldedSkill, never> {
  constructor(
    private readonly interactor: ScaffoldSkill,
    private readonly params: SkillWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedSkill, string>> {
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}
