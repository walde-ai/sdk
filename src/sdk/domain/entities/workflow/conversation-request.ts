import type { CaseUser } from '@/sdk/domain/entities/case/walde-case';
import type { ConversationChannel } from '@/sdk/domain/entities/channel-connectors';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';

import { MESSAGE_FILE_JSON_SCHEMA, WALDE_SENDER_JSON_SCHEMA } from './whatsapp-message';
import { MAX_CONVERSATION_FILES, MAX_CONVERSATION_MESSAGE_CHARS } from './workflow-limits';

/** A file that goes with the request. It is a file of the case, and a step reads its bytes by its id. */
export interface WaldeConversationFile {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
}

/**
 * What Walde adds to the `input` of `WaldeTrigger.conversation(...)`. Each
 * member fills the field of the state that has its name.
 */
export interface WaldeConversationRequest {
  /** What the person asked for, in one or two sentences of Walde's agent, at most 300 characters. */
  readonly message: string;
  /** Where the person wrote. */
  readonly channel: ConversationChannel;
  /** The Walde user who asked. */
  readonly sender: Extract<CaseUser, { readonly scope: 'walde' }>;
  /** Their display name. */
  readonly senderName: string;
  /** The time of their last message, in ISO 8601. */
  readonly sentAt: string;
  /** The files that go with the request, at most 10. */
  readonly files: readonly WaldeConversationFile[];
}

const CHANNELS: readonly ConversationChannel[] = Object.freeze(['whatsapp', 'telegram', 'hub'] as const);

/** The type `WaldeConversationRequest` as JSON Schema. The platform tests what it sends against it. */
export const CONVERSATION_REQUEST_JSON_SCHEMA: JsonSchemaDocument = Object.freeze({
  type: 'object',
  properties: {
    message: { type: 'string', maxLength: MAX_CONVERSATION_MESSAGE_CHARS },
    channel: { enum: CHANNELS },
    sender: WALDE_SENDER_JSON_SCHEMA,
    senderName: { type: 'string' },
    sentAt: { type: 'string' },
    files: { type: 'array', items: MESSAGE_FILE_JSON_SCHEMA, maxItems: MAX_CONVERSATION_FILES },
  },
  required: ['message', 'channel', 'sender', 'senderName', 'sentAt', 'files'],
  additionalProperties: false,
});
