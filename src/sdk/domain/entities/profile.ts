/** The tenant's profile — the stored description. */
export interface TenantProfile {
  readonly description: string;
}

/** The conversation opener's profile: the four registry fields plus the email. */
export interface UserProfile {
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly language: string;
  readonly description: string;
}

/** The flat boot-time aggregate `GET /v1/session-context` answers. */
export interface SessionContext {
  readonly tenantDescription: string;
  readonly openerEmail: string;
  readonly user: {
    readonly firstName: string;
    readonly lastName: string;
    readonly language: string;
    readonly description: string;
  };
  /**
   * The agents of the business that the person can write to, by project and
   * name. Empty unless the conversation takes place on WhatsApp or Telegram.
   */
  readonly businessAgents: readonly BusinessAgentEntry[];
  /** The workflows that Walde's agent may start for the person, by place and title. */
  readonly workflows: readonly ConversationWorkflowEntry[];
}

/** A workflow of the business that a person can start by saying what they need. */
export interface ConversationWorkflowEntry {
  readonly workflow: string;
  readonly siteId: string;
  readonly title: string;
  /** The name of the project, or of a site outside any project. */
  readonly place: string;
  readonly description: string;
  /** Whether the person must say yes before a run starts. */
  readonly confirm: boolean;
  /** Whether the person can change their request after the start. */
  readonly takesChanges: boolean;
}

/** An agent of the business, as a person on WhatsApp or Telegram reaches it. */
export interface BusinessAgentEntry {
  readonly name: string;
  readonly project: string;
  /** The shortest name that leads to this agent alone, such as `@support`. */
  readonly address: string;
  readonly description: string;
}

/** The agent caller's self-identification a set op carries (run-token callers). */
export interface ProfileOperationAuthor {
  readonly name: string;
}
