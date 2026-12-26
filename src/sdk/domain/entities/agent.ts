import type { ConnectorUse } from './connector-use';
import type { WaldePlatformTool } from './inbox';
import type { WaldeSkillClass } from './skill';
import type { WaldeToolClass } from './tool';

const NO_TOOLS: readonly never[] = Object.freeze([]);
const NO_SKILLS: readonly never[] = Object.freeze([]);
const NO_CONNECTORS: readonly never[] = Object.freeze([]);

/**
 * The base class of an agent: who it is, and what it can do. The class is one
 * file of `dev/cloud/src/agents`. It names no model and no runtime: a
 * `WaldeAgentProfile` joins the agent with both, so one agent can run in
 * several ways.
 *
 * An agent has no permission of its own: the grants come from its tools and
 * those of its skills. The class is browser-safe, as `WaldeTask` is.
 */
export abstract class WaldeAgent {
  /** Who the agent is and how it works, 1 to 100,000 characters. Walde adds what the platform needs. */
  abstract readonly instructions: string;

  /** The tools the agent has beside those of its skills. Defaults to none. */
  readonly tools: readonly (WaldeToolClass | WaldePlatformTool)[] = NO_TOOLS;

  /** The skills the agent can load. Defaults to none. */
  readonly skills: readonly WaldeSkillClass[] = NO_SKILLS;

  /** The tools of connectors that every run of the agent may call: `[Stripe.use().allow('listPrices')]`. Defaults to none. */
  readonly connectors: readonly ConnectorUse[] = NO_CONNECTORS;
}

/** The class of a concrete agent, which the platform creates without arguments. */
export type WaldeAgentClass = new () => WaldeAgent;

/** Whether a value is a class that extends `WaldeAgent`. */
export function isWaldeAgentClass(value: unknown): value is WaldeAgentClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeAgent;
}
