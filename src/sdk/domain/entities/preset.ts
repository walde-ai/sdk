import type { WaldeApi } from './api';
import type { WaldeStoreClass } from './store';
import type { WaldeUserPoolClass } from './user-pool';

/**
 * The constructor of an API a preset contributes: a `WaldeApi` subclass the
 * push instantiates once per request, as it does a task file's class.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WaldePresetApiClass = new () => WaldeApi<any, any>;

/**
 * The static side of a preset class: the three members every preset
 * declares. `stores` and `userPools` list the classes it contributes,
 * `apis` maps each API key to its class.
 */
export interface WaldePresetClass {
  readonly name: string;
  readonly stores: readonly WaldeStoreClass[];
  readonly userPools: readonly WaldeUserPoolClass[];
  readonly apis: Readonly<Record<string, WaldePresetApiClass>>;
}

/**
 * The key of the optional static hook a native preset implements to refuse
 * an invalid combination of its own settings. `PresetDefinitionReader` calls
 * it with the preset's name before reading the three members. A symbol key,
 * so it never counts as a setting of a subclass.
 */
export const WALDE_PRESET_CHECK: unique symbol = Symbol.for('walde.preset.check');

/**
 * `WaldePreset`, the base class of every preset.
 *
 * A preset bundles Walde resources configured to work together: the stores,
 * user pools, and APIs it contributes. A project adds one by writing a file
 * under `dev/cloud/src/presets/` that exports one class extending this one,
 * and the push expands it into ordinary stores, pools, and tasks: the
 * platform never sees a preset.
 *
 * A subclass declares three static members, all required:
 *
 * - `stores`: the store classes it contributes, named from their class name;
 * - `userPools`: the user pool classes it contributes, named from their class name;
 * - `apis`: an object mapping each API key to a `WaldeApi` subclass, deployed
 *   as the task `<preset>-<key>`, where the preset's name is its file name.
 *
 * The base class declares none of them, so a subclass may implement them as
 * plain static properties or as static getters.
 */
export abstract class WaldePreset {
  /** A preset is a class read for its static members; it is never instantiated. */
  protected constructor() {}
}

/**
 * The input and output types of one API a preset contributes, as the
 * frontend's `WaldeApiRegistry` carries them. The generated registry in
 * `dev/ui/types/walde-cloud-api/index.d.ts` writes each preset API as
 * `'<preset>-<key>': WaldePresetApi<typeof Preset, '<key>'>`.
 */
export type WaldePresetApi<
  TPreset extends { readonly apis: object },
  TKey extends keyof TPreset['apis'],
> = TPreset['apis'][TKey] extends abstract new (...args: never[]) => infer TInstance
  ? {
      input: TInstance extends { readonly inputSchema: { safeParse(input: unknown): { data?: infer TInput } } }
        ? TInput
        : unknown;
      output: TInstance extends { handler(...args: never[]): Promise<infer TOutput> } ? TOutput : unknown;
    }
  : never;
