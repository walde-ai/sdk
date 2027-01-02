import type { WhatsAppContent } from '@/sdk/domain/entities/whatsapp-content';

/** The invocation that calls, as the platform is told. */
export interface WhatsAppInvocation {
  /** The name of the task whose code runs. */
  readonly task: string;
  /** Ends a download when the time of the invocation is over. */
  readonly signal: AbortSignal;
}

export interface WhatsAppSend {
  /** The identifier of one of the stage's numbers. */
  readonly number: string;
  /** A customer id, or a phone number that starts with `+`. */
  readonly to: string;
  readonly content: WhatsAppContent;
  /** The same for a repeat of the same send, so that it reaches the customer once. */
  readonly sendKey: string;
}

export interface WhatsAppReadMark {
  readonly number: string;
  readonly messageId: string;
  /** Whether the customer sees that somebody writes. */
  readonly typing: boolean;
}

export interface WhatsAppMediaAddress {
  readonly number: string;
  readonly mediaId: string;
}

/** What Meta answers for a message that it accepted. */
export interface SentWhatsAppMessage {
  readonly messageId: string;
}

/** A file that a customer sent, with its bytes. */
export interface WhatsAppMediaFile {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
}

/**
 * The WhatsApp numbers of the stage, for one operation of a handler. It
 * rejects with a `WaldeWhatsAppError` for a refusal, and with a
 * `WaldeSystemError` when the platform cannot be reached.
 */
export interface IWhatsAppGateway {
  send(message: WhatsAppSend): Promise<SentWhatsAppMessage>;
  markRead(mark: WhatsAppReadMark): Promise<void>;
  fetchMedia(media: WhatsAppMediaAddress): Promise<WhatsAppMediaFile>;
}

export interface IWhatsAppGatewayFactory {
  /**
   * For one operation: its calls share one limit of time.
   *
   * @throws WaldeUsageError where there are no numbers, such as outside a deployed task
   */
  create(invocation: WhatsAppInvocation): IWhatsAppGateway;
}
