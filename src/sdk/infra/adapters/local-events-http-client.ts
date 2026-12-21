import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { LocalEventDispatchDocument, LocalEventDelivery } from '@/sdk/domain/entities/trigger-run';
import { ILocalEventPublisher, LocalEventPublishRequest } from '@/sdk/domain/ports/out/local-event-publisher';
import {
  LocalTriggerHttpClient,
  type FetchLike,
  type LocalRouteRequest,
  type LocalRouteResponse,
} from './local-trigger-http-client';

/** The prefix of the route of every local event publication: `POST /_walde/dev/events/<name>`. */
export const LOCAL_EVENTS_ROUTE_PREFIX = '/_walde/dev/events/';

export interface LocalEventsHttpClientParams {
  readonly baseUrl: string;
  readonly fetchImpl: FetchLike;
}

/**
 * `LocalEventsHttpClient`: publishes an application event to the dev
 * server's event route and answers its document. It is built over the
 * transport of part 2's `LocalTriggerHttpClient`, so it answers a developer
 * the same way the trigger route's client does: a transport failure is the
 * configuration error naming the port, a 404 is the server's refusal about
 * the workspace — no task subscribes to the name — a 400 is a body the
 * route refused, and anything else is unexpected.
 */
export class LocalEventsHttpClient implements ILocalEventPublisher {
  private readonly transport: LocalTriggerHttpClient;

  constructor(params: LocalEventsHttpClientParams) {
    this.transport = new LocalTriggerHttpClient(params);
  }

  async publish(request: LocalEventPublishRequest): Promise<LocalEventDispatchDocument> {
    const subject = `the event "${request.name}"`;
    const route: LocalRouteRequest = {
      path: `${LOCAL_EVENTS_ROUTE_PREFIX}${encodeURIComponent(request.name)}`,
      port: request.port,
      subject,
      body: JSON.stringify(request.data),
    };
    const response: LocalRouteResponse = await this.transport.post(route);
    if (response.status !== 200) {
      throw this.transport.refusalOf(response, route, {
        fallbackMessage: `walde dev refuses the event "${request.name}".`,
        details: { eventName: request.name, port: String(request.port) },
      });
    }
    const document = response.document;
    if (document === undefined || typeof document.eventId !== 'string' || !Array.isArray(document.delivered)) {
      throw new WaldeUnexpectedError(`walde dev answered a body that is not an event publication for ${subject}`, new Error(response.text.slice(0, 500)));
    }
    for (const delivery of document.delivered) {
      if (typeof delivery !== 'object' || delivery === null || typeof (delivery as Partial<LocalEventDelivery>).task !== 'string' || typeof (delivery as Partial<LocalEventDelivery>).triggerId !== 'string' || typeof (delivery as Partial<LocalEventDelivery>).outcome !== 'object') {
        throw new WaldeUnexpectedError(`walde dev answered a delivery that is not one for ${subject}`, new Error(response.text.slice(0, 500)));
      }
    }
    return document as unknown as LocalEventDispatchDocument;
  }
}
