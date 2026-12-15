import { describe, expect, it } from 'vitest';

import type { HttpApiTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { HttpApiInvocationAdapter, decodeApiGatewayV2Event, isApiGatewayV2Event } from '../http-api-invocation-adapter';
import type { HttpApiCompletionMeta } from '../http-api-invocation-adapter';

/**
 * `HttpApiInvocationAdapter` owns every HTTP concept of the runtime: which
 * events it recognizes, how the raw body becomes an input, and how an
 * outcome becomes a response. Its two halves exchange everything one
 * invocation needs, so the adapter keeps nothing between them.
 */
describe('HttpApiInvocationAdapter.canHandle', () => {
  const adapter = new HttpApiInvocationAdapter();

  it('names the http-api trigger kind', () => {
    expect(adapter.triggerKind).toBe('http-api');
  });

  it('recognizes an API Gateway v2 event carrying requestContext.http', () => {
    expect(adapter.canHandle({ requestContext: { http: { method: 'GET', path: '/x' } }, rawPath: '/x' })).toBe(true);
  });

  it('recognizes an event that carries a route key alone, as the dev server synthesizes one', () => {
    expect(adapter.canHandle({ routeKey: 'GET /_walde/api/status-api', body: undefined })).toBe(true);
  });

  it('recognizes a bare { body } object, the shape a handler is also invoked with directly', () => {
    expect(adapter.canHandle({ body: '{"name":"Walde"}' })).toBe(true);
    expect(adapter.canHandle({ body: undefined })).toBe(true);
  });

  it.each([null, undefined, 'event', 42, {}, { requestContext: { requestId: 'r' } }, { headers: {} }])(
    'does not recognize %j',
    (rawEvent) => {
      expect(adapter.canHandle(rawEvent)).toBe(false);
    },
  );
});

/** The cause of the execution of a decoded event, whether its payload was accepted or refused. */
function eventOf(decoded: ReturnType<HttpApiInvocationAdapter['decode']>): { id: string; source: HttpApiTriggerSource } {
  return decoded.ok ? decoded.invocation.event : decoded.event;
}

describe('HttpApiInvocationAdapter.decode', () => {
  const adapter = new HttpApiInvocationAdapter();

  function v2Event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      body: '{"name":"Walde"}',
      rawPath: '/_walde/api/greet-api',
      routeKey: 'POST /_walde/api/greet-api',
      headers: { 'content-type': 'application/json', 'x-tenant': 'acme' },
      requestContext: {
        requestId: 'req-1',
        routeKey: 'POST /_walde/api/greet-api',
        http: { method: 'POST', path: '/_walde/api/greet-api', sourceIp: '203.0.113.7', userAgent: 'walde-sdk/1' },
      },
      ...overrides,
    };
  }

  it('decodes the raw body into the input, verbatim, with the cause of the execution beside it', () => {
    const decoded = adapter.decode(v2Event());

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.input).toEqual({ name: 'Walde' });
    expect(decoded.invocation.event.id).toBe('req-1');
    expect(decoded.invocation.event.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(decoded.invocation.event.source).toEqual({
      kind: 'http-api',
      method: 'POST',
      path: '/_walde/api/greet-api',
      requestId: 'req-1',
      sourceIp: '203.0.113.7',
      userAgent: 'walde-sdk/1',
    });
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty', ''],
  ])('reads an absent body (%s) as the input undefined', (_label, body) => {
    const decoded = adapter.decode(v2Event({ body }));

    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.invocation.input).toBeUndefined();
    }
  });

  it('reads a JSON literal that parses to null as the input null, for the schema to judge', () => {
    const decoded = adapter.decode(v2Event({ body: 'null' }));

    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.invocation.input).toBeNull();
    }
  });

  it('captures the completion metadata of the invocation: the request id, the method, the path and the headers', () => {
    const decoded = adapter.decode(v2Event());

    expect(decoded.completionMeta).toEqual({
      requestId: 'req-1',
      method: 'POST',
      path: '/_walde/api/greet-api',
      headers: { 'content-type': 'application/json', 'x-tenant': 'acme' },
    });
    expect(Object.isFrozen(decoded.completionMeta)).toBe(true);
  });

  it('freezes the event, its source and the metadata, so a later step cannot reshape what was decoded', () => {
    const decoded = adapter.decode(v2Event());

    expect(Object.isFrozen(eventOf(decoded))).toBe(true);
    expect(Object.isFrozen(eventOf(decoded).source)).toBe(true);
  });

  it('fills every absent source member with the empty string', () => {
    const decoded = adapter.decode({ body: undefined });

    expect(eventOf(decoded).source).toEqual({ kind: 'http-api', method: '', path: '', requestId: '', sourceIp: '', userAgent: '' });
    expect(eventOf(decoded).id).toBe('unknown');
  });

  it('gives a synthetic event — a route key, no request id — a local id and its path', () => {
    const decoded = adapter.decode({ body: undefined, rawPath: '/_walde/api/status-api', routeKey: 'GET /_walde/api/status-api' });

    expect(eventOf(decoded).id).toMatch(/^local-\d+$/);
    expect(eventOf(decoded).source.path).toBe('/_walde/api/status-api');
  });

  it('prefers the request path of the request context over the raw path', () => {
    const decoded = adapter.decode(v2Event({ rawPath: '/other' }));

    expect(eventOf(decoded).source.path).toBe('/_walde/api/greet-api');
  });

  it('drops a header whose value is not a string to the empty string', () => {
    const decoded = adapter.decode(v2Event({ headers: { 'x-number': 7, 'x-array': ['a'] } }));

    expect(decoded.completionMeta.headers).toEqual({ 'x-number': '', 'x-array': '' });
  });

  it.each([
    ['a body that is not a string', { name: 'Walde' }],
    ['a body that is not JSON', 'not-json'],
  ])('refuses %s as a malformed payload, and still extracts the event and the completion metadata', (_label, body) => {
    const decoded = adapter.decode(v2Event({ body }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.rejection).toEqual({ reason: 'malformed-payload', message: 'Invalid JSON body' });
    expect(decoded.event.id).toBe('req-1');
    expect(decoded.event.source.method).toBe('POST');
    expect(decoded.completionMeta.requestId).toBe('req-1');
  });

  it('is exposed as the pure decoder and the pure recognizer it delegates to', () => {
    expect(isApiGatewayV2Event(v2Event())).toBe(true);
    const decoded = decodeApiGatewayV2Event({ body: '{"a":1}' });
    expect(decoded.ok).toBe(true);
  });
});

describe('HttpApiInvocationAdapter.complete', () => {
  const adapter = new HttpApiInvocationAdapter();
  const event: HttpApiTriggerSource = {
    kind: 'http-api',
    method: 'POST',
    path: '/_walde/api/greet-api',
    requestId: 'req-1',
    sourceIp: '',
    userAgent: '',
  };
  const completionMeta: HttpApiCompletionMeta = { requestId: 'req-1', method: 'POST', path: '/_walde/api/greet-api', headers: {} };
  const invocationEvent = { id: 'req-1', occurredAt: '2026-12-14T00:00:00.000Z', source: event };

  function complete(outcome: TaskExecutionOutcome<unknown>): { statusCode: number; headers?: Record<string, string>; body: string } {
    return adapter.complete({ outcome, event: invocationEvent, completionMeta });
  }

  const HEADERS = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
  };

  it('answers a success with 200, the output as the payload, an empty metadata and the JSON headers', () => {
    const response = complete({ kind: 'succeeded', output: { greeting: 'Hello, Walde!' }, durationMs: 3 });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toEqual(HEADERS);
    expect(JSON.parse(response.body)).toEqual({ payload: { greeting: 'Hello, Walde!' }, metadata: {} });
  });

  it('answers an output of undefined with 200, the payload key left out the way JSON serializes an undefined value', () => {
    // The parity the wrapper before the task runtime kept: an envelope whose
    // payload is absent, which the frontend client reports as a missing payload.
    const response = complete({ kind: 'succeeded', output: undefined, durationMs: 1 });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ metadata: {} });
  });

  it.each([
    ['a malformed payload', { kind: 'rejected', reason: 'malformed-payload', message: 'Invalid JSON body', issues: [] }],
    ['an input the schema refused', { kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: name (required)', issues: [{ path: ['name'], message: 'required' }] }],
  ] as const)('answers %s with 400, an empty payload and the message in the metadata', (_label, outcome) => {
    const response = complete(outcome);

    expect(response.statusCode).toBe(400);
    expect(response.headers).toEqual(HEADERS);
    expect(JSON.parse(response.body)).toEqual({ payload: {}, metadata: { error: outcome.message } });
  });

  it.each([
    ['missing-input-schema', 'Cloud API handler GreetApi is misconfigured: an input schema is required.'],
    ['invalid-environment', 'Cloud API handler GreetApi requires configuration "TOKEN", which has no value.'],
    ['unauthorized-trigger', 'Task GreetApi does not declare the trigger "http-api" that invoked it.'],
    ['unmatched-invocation', 'Task GreetApi received an invocation that no trigger adapter recognizes.'],
  ] as const)('answers a misconfiguration (%s) with 500 and its message in the metadata', (reason, message) => {
    const response = complete({ kind: 'misconfigured', reason, message, error: new Error(message) });

    expect(response.statusCode).toBe(500);
    expect(response.headers).toEqual(HEADERS);
    expect(JSON.parse(response.body)).toEqual({ payload: {}, metadata: { error: message } });
  });

  it('answers a handler that threw with 500 and the error message in the metadata', () => {
    const response = complete({ kind: 'failed', error: new Error('boom'), message: 'boom', durationMs: 2 });

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body)).toEqual({ payload: {}, metadata: { error: 'boom' } });
  });

  it('answers an unauthenticated caller with 401, the Bearer challenge and the message in the metadata', () => {
    const message = 'Unauthorized: a valid session is required to call this API.';
    const response = complete({ kind: 'unauthenticated', message });

    expect(response.statusCode).toBe(401);
    expect(response.headers).toEqual({ ...HEADERS, 'WWW-Authenticate': 'Bearer' });
    expect(JSON.parse(response.body)).toEqual({ payload: {}, metadata: { error: message } });
  });

  it('answers a forbidden caller with 403 and the message in the metadata', () => {
    const message = 'Forbidden: the signed-in user is not allowed to call this API.';
    const response = complete({ kind: 'forbidden', message });

    expect(response.statusCode).toBe(403);
    expect(response.headers).toEqual(HEADERS);
    expect(JSON.parse(response.body)).toEqual({ payload: {}, metadata: { error: message } });
  });

  it('sets the content type on every path, which the frontend client requires to parse the envelope', () => {
    for (const outcome of [
      { kind: 'succeeded', output: 1, durationMs: 0 },
      { kind: 'rejected', reason: 'invalid-input', message: 'x', issues: [] },
      { kind: 'misconfigured', reason: 'missing-input-schema', message: 'x', error: new Error('x') },
      { kind: 'failed', error: new Error('x'), message: 'x', durationMs: 0 },
    ] as TaskExecutionOutcome<unknown>[]) {
      expect(complete(outcome).headers?.['Content-Type']).toBe('application/json');
    }
  });
});
