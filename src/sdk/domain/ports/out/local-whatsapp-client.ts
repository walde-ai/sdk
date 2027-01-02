import type { LocalEventDispatchDocument } from '@/sdk/domain/entities/trigger-run';

/** A file of a customer, with its bytes in base64. */
export interface LocalWhatsAppFile {
  readonly name: string;
  readonly contentType: string;
  readonly base64: string;
}

/** A message as a customer would send it, for the tasks of the running `walde dev`. */
export interface LocalWhatsAppMessage {
  /** The phone number of the customer, such as `+393335550123`. */
  readonly from: string;
  /** The identifier of the number that receives it. */
  readonly to: string;
  /** What the customer writes, the caption of the file, or the words of a voice note. Empty when there are none. */
  readonly text: string;
  /** The id of the button that the customer presses, or null. */
  readonly buttonId: string | null;
  readonly file: LocalWhatsAppFile | null;
}

export interface LocalWhatsAppMessageRequest extends LocalWhatsAppMessage {
  /** The port `walde dev` serves on. */
  readonly port: number;
}

export interface ILocalWhatsAppClient {
  /**
   * Delivers the message and answers one delivery per task. Throws
   * `WaldeConfigurationError` when `walde dev` is not running,
   * `WaldeValidationError` when no task receives the messages or the message
   * is refused, and `WaldeUnexpectedError` for any other answer.
   */
  receive(request: LocalWhatsAppMessageRequest): Promise<LocalEventDispatchDocument>;
}
