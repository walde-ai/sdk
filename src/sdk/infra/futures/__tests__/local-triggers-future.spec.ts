import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import { LocalTriggerHttpClient } from '@/sdk/infra/adapters/local-trigger-http-client';
import { LocalTriggersFuture } from '../local-triggers-future';

/**
 * `localTriggers().run(...).resolve()` (spec
 * issues/2026-12-15-scheduled-event-triggers, part 2): posts to the trigger
 * route of `walde dev` and answers the outcome document, mapping what can
 * go wrong on the way to the SDK's errors.
 */
function clientAnswering(respond: (url: string, init?: Record<string, unknown>) => Promise<Response>): LocalTriggersFuture {
  return new LocalTriggersFuture(
    { port: 3001 },
    new LocalTriggerHttpClient({ baseUrl: 'http://127.0.0.1:3001', fetchImpl: respond }),
  );
}

describe('LocalTriggersFuture', () => {
  it('posts to the trigger route with the data as the JSON body, and answers the document', async () => {
    const calls: { url: string; init: Record<string, unknown> | undefined }[] = [];
    const document = { task: 'nightly-digest', triggerId: 'schedule', outcome: { kind: 'succeeded', durationMs: 12 } };
    const future = clientAnswering(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(document), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const result = await future.run({ taskName: 'nightly-digest', triggerId: 'schedule', data: { olderThanDays: 30 } }).resolve();

    expect(result.unwrap()).toEqual(document);
    expect(calls).toEqual([{
      url: 'http://127.0.0.1:3001/_walde/dev/triggers/nightly-digest/schedule',
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ olderThanDays: 30 }) },
    }]);
  });

  it('sends no body when no data replaces the schedule\'s static input', async () => {
    let body: unknown = 'unset';
    const future = clientAnswering(async (_url, init) => {
      body = init?.body;
      return new Response(JSON.stringify({ task: 't', triggerId: 's', outcome: { kind: 'failed', message: 'boom', durationMs: 1 }, deadLetter: 'dev/cloud/.walde/dead-letters/t/s.jsonl' }), { status: 200 });
    });

    const result = await future.run({ taskName: 't', triggerId: 's' }).resolve();

    expect(body).toBeUndefined();
    expect(result.unwrap().deadLetter).toBe('dev/cloud/.walde/dead-letters/t/s.jsonl');
  });

  it('maps a transport failure to WaldeConfigurationError with the message that names the port and the command', async () => {
    const future = clientAnswering(async () => {
      throw new TypeError('fetch failed');
    });

    const result = await future.run({ taskName: 'nightly-digest', triggerId: 'schedule' }).resolve();

    expect(result.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(result.unwrapErr().message).toBe('walde dev is not running on port 3001. Start it with: walde dev');
  });

  it('maps the route\'s 404 to WaldeValidationError with the server\'s message and the code', async () => {
    const future = clientAnswering(async () => new Response(JSON.stringify({ error: 'Task "x" declares no trigger "nightly". Its triggers: schedule.', code: 'unknown-trigger' }), { status: 404 }));

    const result = await future.run({ taskName: 'x', triggerId: 'nightly' }).resolve();

    const error = result.unwrapErr();
    expect(error).toBeInstanceOf(WaldeValidationError);
    expect(error.message).toBe('Task "x" declares no trigger "nightly". Its triggers: schedule.');
    expect(error.details).toMatchObject({ code: 'unknown-trigger', task: 'x', triggerId: 'nightly' });
  });

  it('answers the chain itself from resolve(), and nothing before run()', async () => {
    const future = clientAnswering(async () => new Response('{}', { status: 200 }));

    expect((await future.resolve()).unwrap()).toBe(future);
  });
});
