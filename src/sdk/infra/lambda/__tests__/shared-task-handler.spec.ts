import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { LambdaProxyResult } from '../../runtime/http-api-invocation-adapter';
import { createSharedTaskHandler, type SharedTaskEntry, type SharedTaskHandler } from '../shared-task-handler';

class GetOrder extends WaldeApi<unknown, { from: string }> {
  readonly inputSchema = { safeParse: (data: unknown) => ({ success: true as const, data }) };
  async handler(): Promise<{ from: string }> {
    return { from: this.context.execution.taskName };
  }
}
class DeleteOrder extends GetOrder {
  readonly auth = WaldeAuth.groups('admin');
}

const lines: Record<string, unknown>[] = [];
beforeEach(() => {
  lines.length = 0;
  vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); });
});
afterEach(() => vi.restoreAllMocks());

const entry = (name: string, load: SharedTaskEntry['load'], routeName = name): SharedTaskEntry => ({ name, kind: 'api', routeName, load });

function handlerOf(...tasks: SharedTaskEntry[]): SharedTaskHandler {
  return createSharedTaskHandler({ tasks, userPools: [] });
}

function event(routeKey: string | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...(routeKey !== undefined ? { routeKey } : {}),
    requestContext: { requestId: 'req-1', http: { method: 'POST', path: routeKey?.split(' ')[1] ?? '/' } },
    ...extra,
  };
}

async function call(handler: SharedTaskHandler, rawEvent: unknown): Promise<{ status: number; body: { payload: unknown; metadata: Record<string, unknown> } }> {
  const answer = (await handler.handle(rawEvent)) as LambdaProxyResult;
  return { status: answer.statusCode, body: JSON.parse(answer.body) };
}

describe('SharedTaskHandler', () => {
  it('runs the task of the matched route, constructing each once at its first request', async () => {
    const loadGet = vi.fn(async () => new GetOrder());
    const loadList = vi.fn(async () => new GetOrder());
    const handler = handlerOf(entry('get-order', loadGet), entry('list-orders', loadList, 'orders'));

    expect(await call(handler, event('POST /get-order'))).toEqual({ status: 200, body: { payload: { from: 'get-order' }, metadata: {} } });
    expect(await call(handler, event('GET /get-order'))).toMatchObject({ status: 200 });
    expect(loadGet).toHaveBeenCalledTimes(1);
    expect(loadList).not.toHaveBeenCalled();
    expect((await call(handler, event('POST /orders'))).body.payload).toEqual({ from: 'list-orders' });
    expect(lines.map((line) => line.taskName)).toContain('list-orders');
  });

  it('finds a task at a path of several parts, compared whole, and never at its name', async () => {
    const handler = handlerOf(entry('get-order', async () => new GetOrder(), 'orders/one'), entry('list-orders', async () => new GetOrder(), 'orders'));

    expect((await call(handler, event('POST /orders/one'))).body.payload).toEqual({ from: 'get-order' });
    expect((await call(handler, event('GET /orders'))).body.payload).toEqual({ from: 'list-orders' });
    for (const route of ['/get-order', '/orders/one/', '/orders/One', '/orders/one/two']) {
      expect((await call(handler, event(`POST ${route}`))).status).toBeGreaterThanOrEqual(400);
    }
  });

  it('hands the request as it arrived to the task that asks for it, and a parsed input to the one beside it', async () => {
    class ReceiveHook extends WaldeApi<WaldeRawRequest, { text: string; signature: string | null }> {
      readonly inputSchema = WaldeInput.rawRequest();
      async handler(request: WaldeRawRequest): Promise<{ text: string; signature: string | null }> {
        return { text: request.text(), signature: request.headers['x-signature'] ?? null };
      }
    }
    class Echo extends WaldeApi<unknown, unknown> {
      readonly inputSchema = { safeParse: (data: unknown) => ({ success: true as const, data }) };
      async handler(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const handler = handlerOf(entry('echo', async () => new Echo()), entry('receive-hook', async () => new ReceiveHook()));
    const request = { headers: { 'content-type': 'application/json', 'X-Signature': 'abc' }, body: '{ "id":  1 }', isBase64Encoded: false };

    expect((await call(handler, event('POST /echo', request))).body.payload).toEqual({ id: 1 });
    expect((await call(handler, event('POST /receive-hook', request))).body.payload).toEqual({ text: '{ "id":  1 }', signature: 'abc' });
  });

  it('checks the auth rule of the called task alone', async () => {
    const handler = handlerOf(entry('get-order', async () => new GetOrder()), entry('delete-order', async () => new DeleteOrder()));

    expect((await call(handler, event('POST /delete-order'))).status).toBeGreaterThanOrEqual(400);
    expect((await call(handler, event('POST /get-order'))).status).toBe(200);
  });

  it('never lets the body, the query, a header or the raw path choose the task', async () => {
    const handler = handlerOf(entry('get-order', async () => new GetOrder()), entry('delete-order', async () => new DeleteOrder()));
    const answer = await call(handler, event('POST /get-order', {
      rawPath: '/delete-order',
      rawQueryString: 'task=delete-order',
      headers: { 'x-walde-task': 'delete-order' },
      body: JSON.stringify({ taskName: 'delete-order', routeKey: 'POST /delete-order' }),
    }));
    expect(answer.body.payload).toEqual({ from: 'get-order' });
  });

  it.each([
    ['a route the bundle does not hold', event('POST /drop-order'), 'POST /drop-order'],
    ['the default route', event('$default'), '$default'],
    ['no route key', event(undefined), ''],
    ['a bare body', { body: '{"taskName":"get-order"}' }, ''],
  ])('answers 500 misconfigured with an error id for %s', async (_case, rawEvent, routeKey) => {
    const answer = await call(handlerOf(entry('get-order', async () => new GetOrder())), rawEvent);

    expect(answer.status).toBe(500);
    expect(answer.body.metadata).toMatchObject({ code: 'misconfigured' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ message: 'Task misconfigured', severity: 'WARN', reason: 'unknown-route', routeKey });
    expect(answer.body.metadata.errorId).toBe(lines[0].errorId);
    expect(lines[0].errorId).toBeTruthy();
  });

  it('throws for an event of a transport it does not serve', async () => {
    await expect(handlerOf(entry('get-order', async () => new GetOrder())).handle({ Records: [] })).rejects.toBeInstanceOf(WaldeConfigurationError);
  });

  it('keeps the failure of a module that throws while loading, for its own task alone', async () => {
    const load = vi.fn(async (): Promise<GetOrder> => { throw new Error('ERP_URL is not set'); });
    const handler = handlerOf(entry('broken', load), entry('get-order', async () => new GetOrder()));

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const answer = await call(handler, event('POST /broken'));
      expect(answer).toMatchObject({ status: 500, body: { metadata: { code: 'internal' } } });
      expect(JSON.stringify(answer.body)).not.toContain('ERP_URL');
    }
    expect(load).toHaveBeenCalledTimes(1);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ message: 'Task failed', severity: 'ERROR', taskName: 'broken', errorMessage: 'ERP_URL is not set' });
    expect((await call(handler, event('POST /get-order'))).status).toBe(200);
  });

  it('answers a module that throws a value without a text', async () => {
    const handler = handlerOf(entry('broken', async () => { throw Object.create(null); }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await call(handler, event('POST /broken'))).status).toBe(500);
    }
    expect(lines[1]).toMatchObject({ message: 'Task failed', errorMessage: 'the task threw a value that has no text' });
  });

  it('treats a class whose constructor throws like a module that throws', async () => {
    const handler = handlerOf(entry('broken', async () => { throw new TypeError('x is not a constructor'); }));
    expect((await call(handler, event('POST /broken'))).status).toBe(500);
  });
});
