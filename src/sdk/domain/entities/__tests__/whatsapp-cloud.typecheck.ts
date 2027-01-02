/**
 * Compile-time pins of WhatsApp in the code of a task (issue #2088): a chain
 * without the grant does not compile, and each kind of message asks for what
 * it needs.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import type { SentWhatsAppMessage, WaldeCloud, WaldeWhatsAppCustomerMessage, WhatsAppMediaFile } from '../../../../browser';
import { EventTriggerSource, WaldeCases, WaldeTask, WaldeTrigger, WaldeWhatsApp, WaldeWhatsAppTemplate } from '../../../../browser';

type Source = EventTriggerSource<WaldeWhatsAppCustomerMessage>;

class OrderReady extends WaldeWhatsAppTemplate {
  static readonly category = WaldeWhatsAppTemplate.UTILITY;
  static readonly variables = { name: 'Giulia', order: '4821' };
  static readonly body = { it: 'Ciao {{name}}, il tuo ordine {{order}} è pronto.' };
}

class Untranslated extends WaldeWhatsAppTemplate {
  static readonly category = WaldeWhatsAppTemplate.UTILITY;
  static readonly variables = {};
}

export class AnswerCustomer extends WaldeTask<WaldeWhatsAppCustomerMessage, void, Source> {
  readonly inputSchema = WaldeWhatsApp.Message.payload;
  readonly triggers = [WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message)];
  readonly permissions = [WaldeWhatsApp.grant().send()] as const;

  async handler(message: WaldeWhatsAppCustomerMessage): Promise<void> {
    const whatsapp = this.cloud().whatsapp({ number: message.number.identifier });
    await whatsapp.message(message.messageId).markRead({ typing: true }).resolve();
    const sent: Result<SentWhatsAppMessage, WaldeError> = await whatsapp.to(message.customer.id).text('Yes, until seven.').resolve();
    if (sent.isErr()) {
      throw sent.unwrapErr();
    }
    const reply = this.cloud().whatsapp().to('+393335550123');
    await reply.buttons({ body: 'Shall we keep it?', buttons: [{ id: 'yes', title: 'Yes' }] }).resolve();
    await reply.image({ url: 'https://example.com/a.jpg' }).resolve();
    await reply.document({ url: 'https://example.com/a.pdf', fileName: 'a.pdf', caption: 'The bill' }).resolve();
    // @ts-expect-error a document has a name
    await reply.document({ url: 'https://example.com/a.pdf' }).resolve();
    // @ts-expect-error nothing sends a video
    await reply.video({ url: 'https://example.com/a.mp4' }).resolve();
    await reply.template(OrderReady, { language: 'it', variables: { name: 'Ada', order: '7' } }).resolve();
    // @ts-expect-error the template has no text in this language
    await reply.template(OrderReady, { language: 'en', variables: { name: 'Ada', order: '7' } }).resolve();
    // @ts-expect-error a variable has no value
    await reply.template(OrderReady, { language: 'it', variables: { name: 'Ada' } }).resolve();
    // @ts-expect-error the template has no such variable
    await reply.template(OrderReady, { language: 'it', variables: { name: 'Ada', order: '7', city: 'Rome' } }).resolve();
    // @ts-expect-error a template needs its texts
    await reply.template(Untranslated, { language: 'it', variables: {} }).resolve();
    if (message.media !== null) {
      const file: Result<WhatsAppMediaFile, WaldeError> = await whatsapp.media(message.media.id).download().resolve();
      void file;
    }
    await thank(this.cloud(), message.customer.id);
  }
}

/** A helper names the grant that it needs. */
async function thank(cloud: WaldeCloud<[ReturnType<ReturnType<typeof WaldeWhatsApp.grant>['send']>]>, customer: string): Promise<void> {
  await cloud.whatsapp().to(customer).text('Thank you').resolve();
}

export class ForgottenGrant extends WaldeTask<WaldeWhatsAppCustomerMessage, void, Source> {
  readonly inputSchema = WaldeWhatsApp.Message.payload;
  readonly triggers = [WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message)];
  readonly permissions = [WaldeCases.grant().read()] as const;

  async handler(message: WaldeWhatsAppCustomerMessage): Promise<void> {
    // @ts-expect-error missing permission: add .grant().send() for this whatsapp to readonly permissions
    this.cloud().whatsapp().to(message.customer.id);
    // @ts-expect-error a helper that sends needs the grant
    await thank(this.cloud(), message.customer.id);
  }
}
