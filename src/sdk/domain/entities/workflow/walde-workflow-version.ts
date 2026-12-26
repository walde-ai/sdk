import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';

/**
 * Abstract base class of a version class: one form that the state of a
 * workflow has, or had. Declare it in
 * `dev/cloud/src/workflows/<name>.versions.ts`, beside the workflow, and list
 * it in `WaldeWorkflow.versions(...)`.
 *
 * Every class except the newest also has a static `upgrade(state)`, which
 * turns a state of its form into one of the class above it. Runs of the older
 * version call it when they move, so it must depend on nothing but the state:
 * no clock, no random value, and no request.
 */
export abstract class WaldeWorkflowVersion {
  /** The name of this form, 1 to 64 characters that no other class of the workflow has, such as its date. */
  static readonly version: string = '';

  /** The schema of the state in this form, one `z.object({...})` that JSON can hold. */
  // The state of a subclass is not known here, and an `upgrade` checks it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  static readonly stateSchema: WaldeInputSchema<any>;

  /** The steps that have another key in the class above, by their key in this one. */
  static readonly renamedSteps: Readonly<Record<string, string>> = Object.freeze({});
}

/** The static side of a version class. */
export interface WaldeWorkflowVersionClass {
  readonly version: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly stateSchema: WaldeInputSchema<any>;
  readonly renamedSteps: Readonly<Record<string, string>>;
}

/** The state that a version class describes. */
export type WaldeWorkflowVersionState<TClass> = TClass extends { readonly stateSchema: WaldeInputSchema<infer TState> } ? TState : never;

/** Whether a value is a class that extends `WaldeWorkflowVersion`. */
export function isWaldeWorkflowVersionClass(value: unknown): value is WaldeWorkflowVersionClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeWorkflowVersion;
}
