import type { CaseUser } from '@/sdk/domain/entities/case/walde-case';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';

/** A file that came with a WhatsApp message. It is a file of the case, and a step reads its bytes by its id. */
export interface WaldeWhatsAppFile {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
}

/** What `WaldeTrigger.whatsapp(...)` gives a workflow. Each member fills the field of the state that has its name. */
export interface WaldeWhatsAppMessage {
  /** The text without the command, empty when the sender wrote only the command. */
  readonly message: string;
  /** The command without its slash. */
  readonly command: string;
  readonly channel: 'whatsapp';
  /** The Walde user who wrote. */
  readonly sender: Extract<CaseUser, { readonly scope: 'walde' }>;
  /** Their display name. */
  readonly senderName: string;
  /** The time of the message, in ISO 8601. */
  readonly sentAt: string;
  /** The images and documents, in the order they were sent. */
  readonly files: readonly WaldeWhatsAppFile[];
}

const TEXT = Object.freeze({ type: 'string' });

/** A Walde user, as every message to Walde names its sender. */
export const WALDE_SENDER_JSON_SCHEMA: JsonSchemaDocument = Object.freeze({
  type: 'object',
  properties: { scope: { const: 'walde' }, userId: TEXT },
  required: ['scope', 'userId'],
  additionalProperties: false,
});

/** One file that came with a message to Walde. */
export const MESSAGE_FILE_JSON_SCHEMA: JsonSchemaDocument = Object.freeze({
  type: 'object',
  properties: { id: TEXT, name: TEXT, contentType: TEXT },
  required: ['id', 'name', 'contentType'],
  additionalProperties: false,
});

/** The type `WaldeWhatsAppMessage` as JSON Schema. The platform tests what it sends against it. */
export const WHATSAPP_MESSAGE_JSON_SCHEMA: JsonSchemaDocument = Object.freeze({
  type: 'object',
  properties: {
    message: TEXT,
    command: TEXT,
    channel: { const: 'whatsapp' },
    sender: WALDE_SENDER_JSON_SCHEMA,
    senderName: TEXT,
    sentAt: TEXT,
    files: { type: 'array', items: MESSAGE_FILE_JSON_SCHEMA },
  },
  required: ['message', 'command', 'channel', 'sender', 'senderName', 'sentAt', 'files'],
  additionalProperties: false,
});

/** Names that no workflow can declare as a command, because Walde may use them itself one day. The platform has the same list. */
export const RESERVED_CHANNEL_COMMANDS: readonly string[] = Object.freeze(['start', 'stop', 'help', 'settings', 'walde']);
