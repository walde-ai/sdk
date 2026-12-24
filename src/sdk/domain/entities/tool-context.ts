import type { Option } from '@/std';

import type { ITaskLogger } from './task-context';

/** The person an agent talks with, who is always a user of the tenant. */
export interface WaldeRunPerson {
  readonly email: string;
  readonly name: string;
  /** The ISO 639-1 code of the person's profile, or the empty string when the profile has none. */
  readonly language: string;
}

/** What identifies the call of a tool: the agent's run, and the call inside it. */
export interface WaldeToolRun {
  /** The id of the agent's run. */
  readonly id: string;
  /** The agent that called the tool. */
  readonly agent: string;
  /** The profile the agent runs under. */
  readonly profile: string;
  /**
   * The key of this call, which stays the same when the same call is made
   * again after an interruption. A handler hands it to any operation that
   * must happen once.
   */
  readonly callKey: string;
  /** The person the agent talks with, or `none` when it talks with nobody. */
  readonly person: Option<WaldeRunPerson>;
}

/** What a tool reads on `this.context` while its handler runs. */
export interface WaldeToolContext {
  readonly logger: ITaskLogger;
  /** Fires when the run is stopped. A handler that ignores it runs until it returns, and its result is dropped. */
  readonly signal: AbortSignal;
  readonly run: WaldeToolRun;
}
