import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeUnexpectedError, WaldeValidationError } from '@/sdk/domain/errors';
import { LocalEventsHttpClient, LOCAL_EVENTS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-events-http-client';
import { LocalEventsFuture } from '../local-events-future';

/**
 * `localEvents().emit(...).resolve()` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): posts an
 * application event to the event route of `walde dev` and answers its
 * deliveries, mapping what can go wrong on the way to the SDK's errors.
 */
function futureAnswering(respond: (url: string, init?: Record<string, unknown>) => Promise<Response>): LocalEventsFuture {
  return new LocalEventsFuture(
    { port: 3001 },
    new LocalEventsHttpClient({ baseUrl: 'http://127.0.0.1:3001', fetchImpl: respond }),
  );
}

const DOCUMENT = {
  eventId: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
  delivered: [{ task: 'sync-crm', triggerId: 'on-lead', outcome: { kind: 'succeeded', durationMs: 8 } }],
};

describe('LocalEventsFuture', () => {
  it('posts to the event route with the payload as the JSON body, and answers the deliveries', async () => {
    const calls: { url: string; init: Record<string, unknown> | undefined }[] = [];
    const future = futureAnswering(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(DOCUMENT), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const result = await future.emit({ name: 'lead.created', data: { leadId: 'l-1' } }).resolve();

    expect(result.unwrap()).toEqual(DOCUMENT);
    expect(calls).toEqual([{
      url: `http://127.0.0.1:3001${LOCAL_EVENTS_ROUTE_PREFIX}lead.created`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId: 'l-1' }) },
    }]);
    expect(LOCAL_EVENTS_ROUTE_PREFIX).toBe('/_walde/dev/events/');
  });

  it('names the port it was given, and the route of an event whose name carries a dot or a dash', async () => {
    const urls: string[] = [];
    const future = new LocalEventsFuture(
      { port: 4100 },
      new LocalEventsHttpClient({ baseUrl: 'http://127.0.0.1:4100', fetchImpl: async (url) => { urls.push(url); return new Response(JSON.stringify(DOCUMENT), { status: 200 }); } }),
    );

    await future.emit({ name: 'order-paid.v2', data: {} }).resolve();

    expect(urls).toEqual(['http://127.0.0.1:4100/_walde/dev/events/order-paid.v2']);
  });

  it('maps a transport failure to WaldeConfigurationError with the message that names the port and the command', async () => {
    const future = futureAnswering(async () => {
      throw new TypeError('fetch failed');
    });

    const result = await future.emit({ name: 'lead.created', data: {} }).resolve();

    expect(result.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(result.unwrapErr().message).toBe('walde dev is not running on port 3001. Start it with: walde dev');
  });

  it('maps the route\'s 404, a name nothing subscribes to, to WaldeValidationError with the server\'s message and the code', async () => {
    const future = futureAnswering(async () => new Response(JSON.stringify({ error: 'No task subscribes to lead.creted. Subscribed events: lead.created.', code: 'unknown-event' }), { status: 404 }));

    const result = await future.emit({ name: 'lead.creted', data: {} }).resolve();

    const error = result.unwrapErr();
    expect(error).toBeInstanceOf(WaldeValidationError);
    expect(error.message).toBe('No task subscribes to lead.creted. Subscribed events: lead.created.');
    expect(error.details).toMatchObject({ code: 'unknown-event', eventName: 'lead.creted' });
  });

  it('maps the route\'s 400, a body it refused, to WaldeValidationError too', async () => {
    const future = futureAnswering(async () => new Response(JSON.stringify({ error: 'The body of an event publication must be a JSON object: the payload of the event.', code: 'invalid-body' }), { status: 400 }));

    const result = await future.emit({ name: 'lead.created', data: {} }).resolve();

    const error = result.unwrapErr();
    expect(error).toBeInstanceOf(WaldeValidationError);
    expect(error.message).toBe('The body of an event publication must be a JSON object: the payload of the event.');
    expect(error.details).toMatchObject({ code: 'invalid-body', eventName: 'lead.created' });
  });

  it('answers WaldeUnexpectedError for an answer that is not an event publication, or a status it does not know', async () => {
    const notADocument = futureAnswering(async () => new Response(JSON.stringify({ hello: 'world' }), { status: 200 }));
    expect((await notADocument.emit({ name: 'lead.created', data: {} }).resolve()).unwrapErr()).toBeInstanceOf(WaldeUnexpectedError);

    const notJson = futureAnswering(async () => new Response('nope', { status: 200 }));
    expect((await notJson.emit({ name: 'lead.created', data: {} }).resolve()).unwrapErr()).toBeInstanceOf(WaldeUnexpectedError);

    const broken = futureAnswering(async () => new Response(JSON.stringify({ eventId: 'e', delivered: [{ task: 7 }] }), { status: 200 }));
    expect((await broken.emit({ name: 'lead.created', data: {} }).resolve()).unwrapErr()).toBeInstanceOf(WaldeUnexpectedError);
  });

  it('answers the chain itself from resolve(), and nothing before emit()', async () => {
    const future = futureAnswering(async () => new Response('{}', { status: 200 }));

    expect((await future.resolve()).unwrap()).toBe(future);
  });
});
