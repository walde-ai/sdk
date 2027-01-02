import type { Result } from '@/std';
import type { WaldeWhatsAppButtonsParams, WaldeWhatsAppDocumentParams, WaldeWhatsAppImageParams } from '@/sdk/domain/entities/whatsapp-content';
import type { WaldeWhatsAppTemplateClass } from '@/sdk/domain/entities/whatsapp-template';
import type { WaldeWhatsAppTemplateParams } from '@/sdk/domain/entities/whatsapp-template-message';
import type { WaldeError } from '@/sdk/domain/errors';
import type { SentWhatsAppMessage, WhatsAppMediaFile } from '@/sdk/domain/ports/out/whatsapp-gateway';

/** One of the stage's numbers. `default` when no name is given. */
export interface WhatsAppNumberParams {
  /** The name that the stage gives the number, such as `message.number.identifier`. */
  readonly number: string;
}

/** One operation on WhatsApp: resolve it to run it. */
export interface WaldeWhatsAppResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/** What one customer can be sent. A result says that Meta accepted the message; whether it arrived comes as `WaldeWhatsApp.Status`. */
export interface WaldeWhatsAppRecipientOperations {
  /** At most 4,096 characters. */
  text(body: string): WaldeWhatsAppResolvable<SentWhatsAppMessage>;
  buttons(params: WaldeWhatsAppButtonsParams): WaldeWhatsAppResolvable<SentWhatsAppMessage>;
  image(params: WaldeWhatsAppImageParams): WaldeWhatsAppResolvable<SentWhatsAppMessage>;
  document(params: WaldeWhatsAppDocumentParams): WaldeWhatsAppResolvable<SentWhatsAppMessage>;
  /**
   * A template of `dev/cloud/src/templates`, by its class. It reaches a
   * customer at any time, also one who never wrote, as soon as Meta has
   * approved its text.
   */
  template<TTemplate extends WaldeWhatsAppTemplateClass>(template: TTemplate, params: WaldeWhatsAppTemplateParams<TTemplate>): WaldeWhatsAppResolvable<SentWhatsAppMessage>;
}

/** A message that a customer sent. */
export interface WaldeWhatsAppReceivedOperations {
  /** Shows the customer that the message was read, and with `typing` that somebody writes an answer. */
  markRead(params?: { readonly typing?: boolean }): WaldeWhatsAppResolvable<void>;
}

/** A file that a customer sent, by the id in the event. Meta keeps it for seven days. */
export interface WaldeWhatsAppMediaOperations {
  download(): WaldeWhatsAppResolvable<WhatsAppMediaFile>;
}

/** One WhatsApp number of the stage, `this.cloud().whatsapp()`. */
export interface WaldeCloudWhatsAppOperations {
  /** A customer id, or a phone number that starts with `+`. For 24 hours after a message of theirs a customer can get anything, and after that a template. */
  to(customer: string): WaldeWhatsAppRecipientOperations;
  message(messageId: string): WaldeWhatsAppReceivedOperations;
  media(mediaId: string): WaldeWhatsAppMediaOperations;
}
