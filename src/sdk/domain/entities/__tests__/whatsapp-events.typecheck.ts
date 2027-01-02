/**
 * Compile-time pins of the events of WhatsApp: a task that subscribes to one
 * takes its payload, and the message of a customer is not the message of a
 * Walde user, which starts a workflow.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { EventTriggerSource, WaldeWhatsAppCustomerMessage, WaldeWhatsAppMessage, WaldeWhatsAppMessageStatus } from '../../../../browser';
import { WaldeTask, WaldeTrigger, WaldeWhatsApp } from '../../../../browser';

export class AnswerCustomer extends WaldeTask<WaldeWhatsAppCustomerMessage, void, EventTriggerSource<WaldeWhatsAppCustomerMessage>> {
  readonly inputSchema = WaldeWhatsApp.Message.payload;
  readonly triggers = [WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message)];

  async handler({ text, transcription }: WaldeWhatsAppCustomerMessage): Promise<void> {
    const words: string = transcription?.status === 'failed' ? '' : text;
    void words;
  }
}

export class ReadStatus extends WaldeTask<WaldeWhatsAppMessageStatus, void, EventTriggerSource<WaldeWhatsAppMessageStatus>> {
  readonly inputSchema = WaldeWhatsApp.Status.payload;
  // @ts-expect-error the payload of a message is not a status
  readonly triggers = [WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message)];

  async handler(_status: WaldeWhatsAppMessageStatus): Promise<void> {}
}

// @ts-expect-error a Walde user's message is another type
export const toCustomerMessage = (message: WaldeWhatsAppMessage): WaldeWhatsAppCustomerMessage => message;
