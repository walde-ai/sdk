import { type PayloadCheck, TEXT, nullable, objectOf, oneOf, payloadSchemaOf } from './platform-event-payload';
import { WHATSAPP_MESSAGE_EVENT_NAME, WHATSAPP_STATUS_EVENT_NAME } from './walde-cloud-event';
import { type WaldeEventDefinition, definePlatformEvent } from './walde-event';

/**
 * What WhatsApp tells a site about the numbers of its business: a message of
 * a customer, and what became of one that a task sent. `WaldeWhatsAppMessage`
 * is another thing, a Walde user's message to the number of Walde itself.
 */

/** A WhatsApp number of the site. */
export interface WaldeWhatsAppNumberRef {
  /** The name that the project gives the number, such as `default`. */
  readonly identifier: string;
  /** With its country code, such as `+390230561180`. */
  readonly phoneNumber: string;
}

/** A person who writes to the business. */
export interface WaldeWhatsAppContact {
  /** Meta's id of the person at this business. This is the one to store. */
  readonly id: string;
  /** With its country code, or empty when the person hides it behind a username. */
  readonly phoneNumber: string;
}

export interface WaldeWhatsAppCustomer extends WaldeWhatsAppContact {
  /** The name of the person's WhatsApp profile, or empty when Meta sends none. */
  readonly name: string;
}

const MESSAGE_TYPES = ['text', 'image', 'document', 'audio', 'video', 'button', 'unsupported'] as const;

/** `unsupported` stands for every kind of message that has no type here, such as a location. */
export type WaldeWhatsAppCustomerMessageType = (typeof MESSAGE_TYPES)[number];

/** A file that a customer sent. The event never holds its bytes. */
export interface WaldeWhatsAppMedia {
  readonly id: string;
  readonly mimeType: string;
  /** Empty when the file has no name, as a photo or a voice note. */
  readonly fileName: string;
}

/** The button that a customer pressed. */
export interface WaldeWhatsAppButton {
  readonly id: string;
  readonly title: string;
}

/**
 * Whether the speech of a voice note became text. With `ready` the text is in
 * `text`. With `failed` nothing could be understood, `text` is empty, and the
 * sound in `media` is all there is.
 */
export interface WaldeWhatsAppTranscription {
  readonly status: 'ready' | 'failed';
}

/** A message of a customer, the payload of `WaldeWhatsApp.Message`. */
export interface WaldeWhatsAppCustomerMessage {
  readonly messageId: string;
  /** When the customer sent it, in ISO 8601. Events keep no order, so this is what orders a conversation. */
  readonly sentAt: string;
  /** The number that the customer wrote to. */
  readonly number: WaldeWhatsAppNumberRef;
  readonly customer: WaldeWhatsAppCustomer;
  readonly type: WaldeWhatsAppCustomerMessageType;
  /** What the customer wrote, the caption of a file, or what a voice note says. Empty when there is none. */
  readonly text: string;
  readonly media: WaldeWhatsAppMedia | null;
  readonly button: WaldeWhatsAppButton | null;
  /** The message that this one answers, or empty. */
  readonly quotedMessageId: string;
  /** Null for every message but a voice note. A voice note arrives once its speech was turned into text, or could not be. */
  readonly transcription: WaldeWhatsAppTranscription | null;
}

const DELIVERY_STATUSES = ['sent', 'delivered', 'read', 'failed'] as const;

export type WaldeWhatsAppDeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** Why a message did not reach the customer. */
export type WaldeWhatsAppDeliveryErrorReason =
  | 'no-number'
  | 'number-not-active'
  | 'window-closed'
  | 'customer-unknown'
  | 'customer-unreachable'
  | 'template-not-approved'
  | 'rate-limited'
  | 'invalid-message'
  | 'media-expired'
  | 'meta-unavailable'
  | 'payment-missing'
  | 'not-on-whatsapp'
  | 'rejected-by-meta';

export interface WaldeWhatsAppDeliveryError {
  readonly reason: WaldeWhatsAppDeliveryErrorReason;
  readonly message: string;
}

/** What became of a message that a task sent, the payload of `WaldeWhatsApp.Status`. */
export interface WaldeWhatsAppMessageStatus {
  /** The id that the send answered with. */
  readonly messageId: string;
  readonly status: WaldeWhatsAppDeliveryStatus;
  /** When it happened, in ISO 8601. */
  readonly at: string;
  /** The number that sent the message. */
  readonly number: WaldeWhatsAppNumberRef;
  readonly customer: WaldeWhatsAppContact;
  /** Null for every status but `failed`. */
  readonly error: WaldeWhatsAppDeliveryError | null;
}

const NUMBER = objectOf<WaldeWhatsAppNumberRef>({ identifier: TEXT, phoneNumber: TEXT });

const CUSTOMER_MESSAGE: PayloadCheck<WaldeWhatsAppCustomerMessage> = objectOf<WaldeWhatsAppCustomerMessage>({
  messageId: TEXT,
  sentAt: TEXT,
  number: NUMBER,
  customer: objectOf<WaldeWhatsAppCustomer>({ id: TEXT, phoneNumber: TEXT, name: TEXT }),
  type: oneOf(MESSAGE_TYPES),
  text: TEXT,
  media: nullable(objectOf<WaldeWhatsAppMedia>({ id: TEXT, mimeType: TEXT, fileName: TEXT })),
  button: nullable(objectOf<WaldeWhatsAppButton>({ id: TEXT, title: TEXT })),
  quotedMessageId: TEXT,
  transcription: nullable(objectOf<WaldeWhatsAppTranscription>({ status: oneOf(['ready', 'failed']) })),
});

const MESSAGE_STATUS: PayloadCheck<WaldeWhatsAppMessageStatus> = objectOf<WaldeWhatsAppMessageStatus>({
  messageId: TEXT,
  status: oneOf(DELIVERY_STATUSES),
  at: TEXT,
  number: NUMBER,
  customer: objectOf<WaldeWhatsAppContact>({ id: TEXT, phoneNumber: TEXT }),
  // The reason is not checked against the list: the platform can name a new one to a task deployed before it.
  error: nullable(objectOf<WaldeWhatsAppDeliveryError>({ reason: TEXT as PayloadCheck<WaldeWhatsAppDeliveryErrorReason>, message: TEXT })),
});

/** `WaldeWhatsApp.Message`. */
export const WHATSAPP_MESSAGE_EVENT: WaldeEventDefinition<WaldeWhatsAppCustomerMessage> = definePlatformEvent({
  name: WHATSAPP_MESSAGE_EVENT_NAME,
  payload: payloadSchemaOf(CUSTOMER_MESSAGE),
});

/** `WaldeWhatsApp.Status`. */
export const WHATSAPP_STATUS_EVENT: WaldeEventDefinition<WaldeWhatsAppMessageStatus> = definePlatformEvent({
  name: WHATSAPP_STATUS_EVENT_NAME,
  payload: payloadSchemaOf(MESSAGE_STATUS),
});
