import { describe, expect, it } from 'vitest';

import type { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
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
    expect(eventOf(decoded).id).toMatch(/^invocation-[0-9a-f-]{36}$/);
  });

  it('gives a synthetic event — a route key, no request id — a random id of its own and its path', () => {
    const first = adapter.decode({ body: undefined, rawPath: '/_walde/api/status-api', routeKey: 'GET /_walde/api/status-api' });
    const second = adapter.decode({ body: undefined, rawPath: '/_walde/api/status-api', routeKey: 'GET /_walde/api/status-api' });

    // The id is the error id of a 500, so two invocations never share one.
    expect(eventOf(first).id).toMatch(/^invocation-[0-9a-f-]{36}$/);
    expect(eventOf(first).id).not.toBe(eventOf(second).id);
    expect(eventOf(first).source.path).toBe('/_walde/api/status-api');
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

  const MISCONFIGURATIONS = [
    ['missing-input-schema', 'Cloud API handler GreetApi is misconfigured: an input schema is required.'],
    ['invalid-environment', 'Cloud API handler GreetApi requires configuration "TOKEN", which has no value.'],
    ['unauthorized-trigger', 'Task GreetApi does not declare the trigger "http-api" that invoked it.'],
    ['unmatched-invocation', 'Task GreetApi received an invocation that no trigger adapter recognizes.'],
  ] as const;

  const INTERNAL_ERROR = { payload: {}, metadata: { error: 'Internal error (error id req-1)', errorId: 'req-1', code: 'internal' } };
  const MISCONFIGURED_ERROR = { payload: {}, metadata: { error: 'Task misconfigured (error id req-1)', errorId: 'req-1', code: 'misconfigured' } };

  // #1942: a task deployed without a required environment value answered the
  // same Internal error as a crash, so a frontend could not tell the two apart.
  it.each(MISCONFIGURATIONS)('answers a misconfiguration (%s) with 500, the code misconfigured and the error id, never its message', (reason, message) => {
    const response = complete({ kind: 'misconfigured', reason, message, error: new Error(message) });

    expect(response.statusCode).toBe(500);
    expect(response.headers).toEqual(HEADERS);
    expect(JSON.parse(response.body)).toEqual(MISCONFIGURED_ERROR);
    expect(response.body).not.toContain('TOKEN');
    expect(response.body).not.toContain('GreetApi');
  });

  // #1752: a handler's exception reached anonymous callers word for word.
  it.each([
    ['a library error carrying a connection string', 'db connect failed: postgres://admin:hunter2@10.0.3.7:5432/prod'],
    ['a runtime TypeError', "Cannot read properties of undefined (reading 'customer')"],
    ['a JSON.parse failure', "Expected property name or '}' in JSON at position 1 (line 1 column 2)"],
  ] as const)('answers a handler that threw %s with 500, Internal error and the error id, never its message', (_label, message) => {
    const response = complete({ kind: 'failed', error: new Error(message), message, durationMs: 2 });

    expect(response.statusCode).toBe(500);
    expect(response.headers).toEqual(HEADERS);
    expect(JSON.parse(response.body)).toEqual(INTERNAL_ERROR);
    expect(response.body).not.toContain(message);
  });

  it('exposes the message of a 500 only when built for walde dev, still naming the error id', () => {
    const devAdapter = new HttpApiInvocationAdapter({ exposeErrorDetails: true });
    const failed = devAdapter.complete({
      outcome: { kind: 'failed', error: new Error('boom'), message: 'boom', durationMs: 2 },
      event: invocationEvent,
      completionMeta,
    });
    const [reason, message] = MISCONFIGURATIONS[1];
    const misconfigured = devAdapter.complete({
      outcome: { kind: 'misconfigured', reason, message, error: new Error(message) },
      event: invocationEvent,
      completionMeta,
    });

    expect(failed.statusCode).toBe(500);
    expect(JSON.parse(failed.body)).toEqual({ payload: {}, metadata: { error: 'boom', errorId: 'req-1', code: 'internal' } });
    expect(misconfigured.statusCode).toBe(500);
    expect(JSON.parse(misconfigured.body)).toEqual({ payload: {}, metadata: { error: message, errorId: 'req-1', code: 'misconfigured' } });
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

/** The registry asks the HTTP adapter first, so it must leave a record of an AWS event to the adapter of its trigger (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('HttpApiInvocationAdapter.canHandle beside the AWS event records', () => {
  it('claims a bare { body } object, as before', () => {
    expect(new HttpApiInvocationAdapter().canHandle({ body: '{"a":1}' })).toBe(true);
  });

  it('claims no record of an AWS event, though a record carries a body too: SQS, and any other source that names itself', () => {
    const adapter = new HttpApiInvocationAdapter();
    const record = { messageId: 'm', body: '{"a":1}', eventSource: 'aws:sqs', eventSourceARN: 'arn:aws:sqs:eu-central-1:1:q' };

    expect(adapter.canHandle(record)).toBe(false);
    expect(adapter.canHandle({ ...record, eventSource: 'aws:dynamodb' })).toBe(false);
    expect(isApiGatewayV2Event(record)).toBe(false);
  });

  it('still claims an API Gateway v2 event and a dev-server route event', () => {
    const adapter = new HttpApiInvocationAdapter();
    expect(adapter.canHandle({ version: '2.0', routeKey: 'POST /x', body: '{}' })).toBe(true);
    expect(adapter.canHandle({ requestContext: { http: { method: 'GET' } }, body: '{}' })).toBe(true);
  });
});

/** With `rawRequest` the input is the request as it arrived (#2078). */
describe('HttpApiInvocationAdapter with rawRequest', () => {
  const adapter = new HttpApiInvocationAdapter({ rawRequest: true });
  const eventOf = (members: Record<string, unknown> = {}, path = '/hook'): Record<string, unknown> => ({
    version: '2.0',
    routeKey: 'POST /hook',
    rawPath: path,
    requestContext: { requestId: 'req-1', http: { method: 'POST', path, sourceIp: '192.0.2.1', userAgent: 'sender/1' } },
    ...members,
  });
  const requestOf = (event: unknown): WaldeRawRequest => {
    const decoded = adapter.decode(event);
    if (!decoded.ok) {
      throw new Error(decoded.rejection.message);
    }
    return decoded.invocation.input as WaldeRawRequest;
  };

  it('keeps the bytes of a text body, JSON or not', () => {
    for (const body of ['{ "name":  "Zoë" }\n', 'a=1&b=two+words', 'not json']) {
      expect(Buffer.from(requestOf(eventOf({ body, isBase64Encoded: false })).body).toString('utf8')).toBe(body);
    }
  });

  it('decodes a base64 body, also of bytes that are not UTF-8', () => {
    const bytes = Buffer.from([0xff, 0x00, 0xfe, 0x0a]);
    expect([...requestOf(eventOf({ body: bytes.toString('base64'), isBase64Encoded: true })).body]).toEqual([...bytes]);
  });

  it.each([undefined, null, ''])('answers an empty body for %j', (body) => {
    expect(requestOf(eventOf({ body })).body.byteLength).toBe(0);
  });

  it('answers the path the sender called, with or without the prefix CloudFront removes', () => {
    expect(requestOf(eventOf()).path).toBe('/_walde/api/hook');
    expect(requestOf(eventOf({}, '/_walde/api/hook?a=1')).path).toBe('/_walde/api/hook');
    expect(requestOf({ rawPath: '/hook', body: '' }).path).toBe('/_walde/api/hook');
  });

  it('keeps repeated parameters in the query string and joined headers, and passes no cookie', () => {
    const request = requestOf(eventOf({
      rawQueryString: 'b=2&a=1&a=x%20y+z',
      queryStringParameters: { a: '1,x y z', b: '2' },
      headers: { 'X-Tag': 'one,two', authorization: 'Basic abc', cookie: 'session=1' },
      cookies: ['session=1'],
    }));
    expect(request.query).toBe('b=2&a=1&a=x%20y+z');
    expect(new URLSearchParams(request.query).getAll('a')).toEqual(['1', 'x y z']);
    expect(request.headers).toEqual({ 'x-tag': 'one,two', authorization: 'Basic abc' });
  });

  it('leaves the trigger source as every other API has it', () => {
    const event = eventOf({ body: '{}', rawQueryString: 'token=secret', headers: { 'x-signature': 'abc' } });
    const raw = adapter.decode(event);
    const json = new HttpApiInvocationAdapter().decode(event);
    expect(raw.ok && raw.invocation.event.source).toEqual(json.ok && json.invocation.event.source);
  });

  it('refuses a body that is not a string', () => {
    expect(adapter.decode(eventOf({ body: { a: 1 } }))).toMatchObject({ ok: false, rejection: { reason: 'malformed-payload' } });
  });
});
