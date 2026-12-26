import type { WaldeAgentClass } from './agent';
import type { WaldeJobRuntime } from './task-runtime-declaration';

/** How a profile appears to the people who can talk with it. */
export interface WaldeAgentChat {
  /** 1 to 40 characters. The chat's handle on WhatsApp and Telegram derives from it. */
  readonly name: string;
  /** What people can ask the agent, 1 to 200 characters. */
  readonly description: string;
}

/**
 * The base class of a profile: an agent joined with the model it thinks with
 * and the container it runs in. The class is one file of
 * `dev/cloud/src/agents`, beside the agents.
 *
 * A profile with `chat` is offered to people as a chat. One without it exists
 * for the steps of a workflow and deploys nothing by itself. The class is
 * browser-safe.
 */
export abstract class WaldeAgentProfile {
  /** The agent the profile runs. */
  abstract readonly agent: WaldeAgentClass;

  /** The model, such as `anthropic/claude-opus-5-5`. The deploy checks that the site's environment offers it. */
  abstract readonly model: string;

  /** The container of each run, from `WaldeRuntime.job(...)`. */
  abstract readonly runtime: WaldeJobRuntime;

  /** Declared, it offers the profile as a chat. */
  readonly chat?: WaldeAgentChat;
}

/** The class of a concrete profile, which the platform creates without arguments. */
export type WaldeAgentProfileClass = new () => WaldeAgentProfile;

/** Whether a value is a class that extends `WaldeAgentProfile`. */
export function isWaldeAgentProfileClass(value: unknown): value is WaldeAgentProfileClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeAgentProfile;
}
