/** An agent of the business that people can talk with, on one site, as the last push deployed it. */
export interface SiteAgent {
  /** The name of its profile, by which `chatNew` starts a conversation. */
  readonly profile: string;
  readonly name: string;
  /** One sentence, or the empty string. */
  readonly description: string;
  readonly handle: string;
  /** The names of the values that `chatNew` has to give it. A person can start only an agent without any. */
  readonly requiredValues: readonly string[];
}

/** What a site offers to the user who asks. */
export interface SiteAgentsOffer {
  /** By name. */
  readonly agents: readonly SiteAgent[];
  /** Whether the user has an Inbox, where the notes of agents arrive, also without an agent to talk to. False with a platform that does not say. */
  readonly hasInbox: boolean;
}
