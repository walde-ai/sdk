import { Future, Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import {
  ReadPresetUserPools,
  type PresetUserPoolInfo,
} from '@/sdk/domain/interactors/workspace/read-preset-user-pools';
import {
  ScaffoldPreset,
  type ScaffoldedPreset,
} from '@/sdk/domain/interactors/workspace/scaffold-preset';

export interface PresetWorkspaceParams {
  /** The preset kind: `auth`. Required by `scaffold()`. */
  readonly kind?: string;
  /** The preset's name, which is its file name; the kind when omitted. */
  readonly name?: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.preset({ kind, name, path })`.
 * Resolving it directly is refused: callers must call `.scaffold().resolve()`.
 */
export class PresetWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldPreset,
    private readonly params: PresetWorkspaceParams,
    private readonly poolsInteractor?: ReadPresetUserPools,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldPresetFuture {
    return new ScaffoldPresetFuture(this.interactor, this.params);
  }

  /**
   * The user pools the preset `name` contributes, read from its file with
   * the push's reader: `preset({ name, path }).userPools().resolve()`.
   */
  userPools(): PresetUserPoolsFuture {
    return new PresetUserPoolsFuture(this.poolsInteractor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .preset({ kind, name, path }).scaffold().resolve() to scaffold a preset.');
  }
}

/** Terminal future for scaffolding a preset file. */
export class ScaffoldPresetFuture extends Future<ScaffoldedPreset, never> {
  constructor(
    private readonly interactor: ScaffoldPreset,
    private readonly params: PresetWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedPreset, string>> {
    if (this.params.kind === undefined) {
      return err('Pass the preset kind: .preset({ kind, name, path }).scaffold().resolve().');
    }
    return await this.interactor.execute({
      kind: this.params.kind,
      ...(this.params.name === undefined ? {} : { name: this.params.name }),
      targetPath: this.params.path,
    });
  }
}

/** Terminal future for reading the user pools a preset contributes. */
export class PresetUserPoolsFuture extends Future<PresetUserPoolInfo[], WaldeError> {
  constructor(
    private readonly interactor: ReadPresetUserPools | undefined,
    private readonly params: PresetWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<PresetUserPoolInfo[], WaldeError | string>> {
    if (this.interactor === undefined) {
      return err('This workspace cannot read presets.');
    }
    if (this.params.name === undefined) {
      return err('Pass the preset name: .preset({ name, path }).userPools().resolve().');
    }
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}
