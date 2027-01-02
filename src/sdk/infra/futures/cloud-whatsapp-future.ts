import type { WaldeWhatsAppButtonsParams, WaldeWhatsAppDocumentParams, WaldeWhatsAppImageParams, WhatsAppContent } from '@/sdk/domain/entities/whatsapp-content';
import type { WaldeWhatsAppTemplateClass } from '@/sdk/domain/entities/whatsapp-template';
import { type WaldeWhatsAppTemplateParams, whatsappTemplateContentOf } from '@/sdk/domain/entities/whatsapp-template-message';
import type { RunCloudWhatsAppOperation } from '@/sdk/domain/interactors/whatsapp/run-cloud-whatsapp-operation';
import type { WaldeCloudWhatsAppOperations, WaldeWhatsAppMediaOperations, WaldeWhatsAppReceivedOperations, WaldeWhatsAppRecipientOperations } from '@/sdk/domain/ports/in/cloud-whatsapp-operations';
import type { SentWhatsAppMessage } from '@/sdk/domain/ports/out/whatsapp-gateway';

import { CloudWhatsAppOperationFuture } from './cloud-whatsapp-operation-future';

/** `this.cloud().whatsapp()`: one WhatsApp number of the stage for the code of a task. */
export class CloudWhatsAppFuture implements WaldeCloudWhatsAppOperations {
  constructor(private readonly operations: Pick<RunCloudWhatsAppOperation, 'send' | 'execute'>, private readonly number: string) {}

  to(customer: string): WaldeWhatsAppRecipientOperations {
    const send = (method: string, content: () => WhatsAppContent) => this.send(method, customer, content);
    return {
      text: (body: string) => send('text', () => ({ kind: 'text', body })),
      buttons: (params: WaldeWhatsAppButtonsParams) => send('buttons', () => ({ kind: 'buttons', body: params.body, buttons: params.buttons })),
      image: (params: WaldeWhatsAppImageParams) => send('image', () => ({ kind: 'image', url: params.url, caption: params.caption ?? '' })),
      document: (params: WaldeWhatsAppDocumentParams) => send('document', () => ({
        kind: 'document', url: params.url, fileName: params.fileName, caption: params.caption ?? '',
      })),
      template: <TTemplate extends WaldeWhatsAppTemplateClass>(template: TTemplate, params: WaldeWhatsAppTemplateParams<TTemplate>) => (
        send('template', () => whatsappTemplateContentOf(template, params))
      ),
    };
  }

  message(messageId: string): WaldeWhatsAppReceivedOperations {
    const { operations, number } = this;
    return {
      markRead: ({ typing = false } = {}) => new CloudWhatsAppOperationFuture(async () => await operations.execute(
        'whatsapp().message().markRead',
        async (gateway) => await gateway.markRead({ number, messageId, typing }),
      )),
    };
  }

  media(mediaId: string): WaldeWhatsAppMediaOperations {
    const { operations, number } = this;
    return {
      download: () => new CloudWhatsAppOperationFuture(async () => await operations.execute(
        'whatsapp().media().download',
        async (gateway) => await gateway.fetchMedia({ number, mediaId }),
      )),
    };
  }

  private send(method: string, to: string, content: () => WhatsAppContent): CloudWhatsAppOperationFuture<SentWhatsAppMessage> {
    return new CloudWhatsAppOperationFuture(async () => await this.operations.send({
      operation: `whatsapp().to().${method}`, number: this.number, to, content: content(),
    }));
  }
}
