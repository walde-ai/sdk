import type { WaldeAgentProfileClass } from './agent-profile';
import type { ConnectorUse } from './connector-use';
import type { WaldePlatformTool } from './inbox';
import type { WaldeInputSchema } from './task-input';
import type { WaldeToolClass } from './tool';

const NO_TOOLS: readonly never[] = Object.freeze([]);
const NO_CONNECTORS: readonly never[] = Object.freeze([]);

/**
 * The base class of an agent step: a goal for an agent, the shape of its
 * input and the shape of its result. The class is one file of
 * `dev/cloud/src/steps`, and a workflow places it with `WaldeStep.of(...)`.
 *
 * The agent works alone and can finish only with a result `outputSchema`
 * accepts, so the schema should have a value for the case in which the goal
 * cannot be reached. The class is browser-safe, as `WaldeTask` is.
 */
export abstract class WaldeAgentStep<TInput, TOutput> {
  /** The input of the step, an object. */
  abstract readonly inputSchema: WaldeInputSchema<TInput>;

  /** The result, an object. The model writes what the schema accepts, and the workflow receives what it parses to. */
  abstract readonly outputSchema: WaldeInputSchema<TOutput>;

  /** The profile that runs the step. It needs no `chat`. */
  abstract readonly agent: WaldeAgentProfileClass;

  /** What the agent has to reach, 1 to 20,000 characters. */
  abstract readonly goal: string;

  /** Tools for this step alone, added to the agent's. Defaults to none. */
  readonly tools: readonly (WaldeToolClass | WaldePlatformTool)[] = NO_TOOLS;

  /** Tools of connectors for the runs of this step alone, added to the agent's, which has none of them itself. Defaults to none. */
  readonly connectors: readonly ConnectorUse[] = NO_CONNECTORS;
}

/** The class of a concrete agent step, which the platform creates without arguments. */
export type WaldeAgentStepClass = new () => WaldeAgentStep<unknown, unknown>;

/** Whether a value is a class that extends `WaldeAgentStep`. */
export function isWaldeAgentStepClass(value: unknown): value is WaldeAgentStepClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeAgentStep;
}
