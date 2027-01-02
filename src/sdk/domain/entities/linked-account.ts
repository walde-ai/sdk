/** Names an account on WhatsApp or Telegram that is linked to a person of the business. */
export interface LinkedAccountKey {
  readonly channel: 'telegram' | 'whatsapp';
  /** The person's id on the channel, as `linkedAccounts().list()` answers it. */
  readonly accountId: string;
}

/**
 * Whether other agents of the business can be reached by name from an account
 * with a default agent: `open` lets the person do it, `exclusive` does not.
 */
export type LinkedAccountPolicy = 'open' | 'exclusive';

/** The agent that gets every message of an account that is for nobody else. */
export interface DefaultAgentSetting {
  readonly projectId: string;
  /** The name of the agent's profile. */
  readonly profile: string;
  readonly policy: LinkedAccountPolicy;
}

export type LinkedAccountRouting =
  | { readonly kind: 'walde' }
  | (DefaultAgentSetting & {
    readonly kind: 'agent';
    /** The empty text when nobody knows it, as `agentName`. */
    readonly projectName: string;
    /** Of an agent that is gone, the last one it had. */
    readonly agentName: string;
    /**
     * Whether a message from the account reaches the agent now. `unknown` when
     * the platform could not read it. `hidden` when you may not see the project
     * of the agent: its ids and names are the empty text then.
     */
    readonly state: 'available' | 'unavailable' | 'unknown' | 'hidden';
  });

/** An account on WhatsApp or Telegram that is linked to a person of the business. */
export interface LinkedAccount extends LinkedAccountKey {
  /** The phone number that WhatsApp showed last; the empty text on Telegram and before the first message. */
  readonly label: string;
  readonly email: string;
  /** Who gets a message from the account that is for nobody else. With an agent, the account does not reach Walde. */
  readonly routing: LinkedAccountRouting;
}
