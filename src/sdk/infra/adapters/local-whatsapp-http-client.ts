import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { LocalEventDispatchDocument } from '@/sdk/domain/entities/trigger-run';
import type { ILocalWhatsAppClient, LocalWhatsAppMessageRequest } from '@/sdk/domain/ports/out/local-whatsapp-client';
import { LOCAL_DEV_CALLER_HEADER, LOCAL_DEV_CALLER_HEADER_VALUE } from '@/sdk/infra/dev/is-local-dev-caller';
import { LocalTriggerHttpClient, type LocalRouteRequest, type LocalTriggerHttpClientParams } from './local-trigger-http-client';

/** Where `walde dev` takes the messages of customers. */
export const LOCAL_WHATSAPP_ROUTE = '/_walde/dev/whatsapp/messages';

/** Hands a message of a customer to the running `walde dev`. */
export class LocalWhatsAppHttpClient implements ILocalWhatsAppClient {
  private readonly transport: LocalTriggerHttpClient;

  constructor(params: LocalTriggerHttpClientParams) {
    this.transport = new LocalTriggerHttpClient(params);
  }

  async receive({ port, ...message }: LocalWhatsAppMessageRequest): Promise<LocalEventDispatchDocument> {
    const route: LocalRouteRequest = { path: LOCAL_WHATSAPP_ROUTE, port, subject: 'the WhatsApp message', headers: { [LOCAL_DEV_CALLER_HEADER]: LOCAL_DEV_CALLER_HEADER_VALUE }, body: JSON.stringify(message) };
    const response = await this.transport.post(route);
    if (response.status !== 200) {
      throw this.transport.refusalOf(response, route, { fallbackMessage: 'walde dev refuses the WhatsApp message.', details: { port: String(port) } });
    }
    const { document } = response;
    if (document === undefined || typeof document.eventId !== 'string' || !Array.isArray(document.delivered)) {
      throw new WaldeUnexpectedError('walde dev answered a body that is not the delivery of a WhatsApp message', new Error(response.text.slice(0, 500)));
    }
    return document as unknown as LocalEventDispatchDocument;
  }
}
