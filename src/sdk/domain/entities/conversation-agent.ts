/** What the reads of the conversations say of the agent and the person. An API from before the agents of the business sends none of it. */
export interface ConversationAgentInfo {
  /** `tenant` with an agent of the business. */
  kind?: 'walde' | 'tenant';
  /** A person opened a `chat`; a `step` of a case opened the other kind. */
  origin?: 'chat' | 'step';
  /** The site and the profile of an agent of the business, empty with an agent of Walde. */
  siteId?: string;
  profile?: string;
  agentName?: string;
  /** False once a push removed the agent, its site is gone, or the conversation is over. */
  agentAvailable?: boolean;
  channel?: string;
  participant?: { email: string; name: string; isYou: boolean };
  /** ISO instant: when the conversation was opened, or when the agent of a step first wrote. `''` where it is not known. */
  startedAt?: string;
  /** ISO instant, or `''` while the conversation is open. */
  endedAt?: string;
  /** Whether the agent of a step has a question that the person has not got yet, because another agent talks with them first. */
  questionHeld?: boolean;
}

/** How far an agent of the business is. */
export interface ConversationRunInfo {
  /** Absent with an agent of Walde. */
  state?: 'starting' | 'ready' | 'idle';
  /** Whether the agent works on a turn now. A stop ends the turn, and so does the end of its container. */
  turnRunning?: boolean;
  /** Why the last run failed or was refused, with empty texts otherwise; until the next message. */
  failure?: { code: string; message: string };
}
