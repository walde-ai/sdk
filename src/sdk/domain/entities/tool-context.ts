import type { Option } from '@/std';

import type { CaseUser } from './case/walde-case';
import type { ITaskLogger } from './task-context';
import type { WaldeToolFiles } from './tool-files';

/** The person an agent talks with: a user of the Walde account, or of a user pool of the site. */
export interface WaldeRunPerson {
  /**
   * The verified address. A user of the account and a user of a pool can have
   * the same one, so a tool of an agent that answers a pool finds its data by
   * `user`.
   */
  readonly email: string;
  /** Empty for a user of a pool that has no name for them. */
  readonly name: string;
  /** The ISO 639-1 code of the person's language, or the empty string when nobody has set one. */
  readonly language: string;
  /**
   * Who the person is, in the form in which a case names its assignee. For
   * `scope: 'pool'` the `userId` is the one of `this.user().id` in an API of
   * the site. A person without it is a user of the account.
   */
  readonly user?: CaseUser;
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
  /** The files that the agent can open, and those that the tool makes for it. */
  readonly files: WaldeToolFiles;
}
