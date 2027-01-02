import type { ChatWorkflowRequestData } from '@walde.ai/ws-protocol';
import type { ConversationAgentInfo, ConversationRunInfo } from './conversation-agent';
import type { ChatCallLine, VoiceCall } from './voice-call';

/**
 * One resolved quote an external-channel user message carried (spec
 * `issues/2026-11-19-external-quotes`): the retrieved member names the
 * quoted message's text, author, conversation, and stable turn locator;
 * the unavailable member states a quote existed that could not be
 * retrieved. Tolerant for older responses (the member is absent when
 * the message quoted nothing or the response predates the field);
 * consumers default it to the empty list.
 */
export type ChatSessionDetailQuote =
  | {
      status: 'retrieved';
      text: string;
      author: 'user' | 'assistant';
      conversationId: string;
      turnNumber: number;
      sameConversation: boolean;
    }
  | { status: 'unavailable' };

export interface ChatSessionDetailMessage {
  role: string;
  text: string;
  /**
   * The files the tenant attached to this user message, present when the
   * message carried attachments. Absent (or empty) for messages without
   * attachments and for assistant messages. Each entry carries the durable
   * `refKey` naming the object under `chat-attachments/` (the v9 contract;
   * rows recorded before the durable chat attachments work are backfilled to
   * the empty string server-side).
   */
  attachments?: Array<{ refKey: string; fileName: string; contentType: string }>;
  /**
   * The quotes the message carried (spec
   * `issues/2026-11-19-external-quotes`), present on external-channel
   * user messages that quoted an earlier message. Optional for older
   * responses; consumers default it to the empty list.
   */
  quoted?: ChatSessionDetailQuote[];
  /** The id of a user message, the same before and after the agent has read it. Absent where the message has none. */
  messageId?: string;
}

/**
 * A turn's thinking, positioned where the thinking happened: one element
 * per turn that thought, immediately before that turn's reply, mapped
 * one-to-one from the chat-read's `thought` element. The `text` is the
 * full thinking of the turn with segments separated by blank lines.
 */
export interface ChatSessionDetailThought {
  kind: 'thought';
  text: string;
}

/**
 * The chat-read response's element union as the SDK models it: ordinary
 * messages (the historical shape, carried for every element the response
 * emitted before the element kinds existed) and the `thought` reasoning
 * rows. Consumers that switch on `kind` type-check against every element
 * kind the response carries.
 */
export type ChatSessionDetailElement = ChatSessionDetailMessage | ChatSessionDetailThought;

export interface ChatSessionDetail extends ConversationAgentInfo, ConversationRunInfo {
  chatId: string;
  agent: string;
  projectId: string | null;
  updatedAt: string;
  messages: ChatSessionDetailElement[];
  /**
   * The conversation's cumulative cost estimate in micro-credits, derived
   * server-side from every cost entry across the whole transcript (spec 05
   * of the metering system). Optional for tolerance against responses
   * recorded before the field existed; consumers default it to `0`.
   */
  costEstimateMicroCredits?: number;
  /**
   * The starts of workflows that Walde's agent has asked for in the
   * conversation, oldest first. Absent when the platform could not read them,
   * and from an older one: keep those that are known.
   */
  workflowRequests?: readonly ChatWorkflowRequest[];
  /**
   * The voice calls of the conversation. Absent when the platform could not
   * read them, where calls are switched off, and from an older platform.
   */
  calls?: readonly VoiceCall[];
  /** What was said in `calls`, absent when they are. */
  callLines?: readonly ChatCallLine[];
}

/** The same as the frame `chat.workflow_request` brings, with its place in the conversation. */
export interface ChatWorkflowRequest extends ChatWorkflowRequestData {
  /** How many elements of `messages` come before it. */
  readonly messagesBefore: number;
}
