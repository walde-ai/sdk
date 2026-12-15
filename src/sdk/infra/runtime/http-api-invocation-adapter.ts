import type { HttpApiTriggerSource, TaskInvocation, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type {
  IInvocationAdapter,
  InvocationCompletionParams,
  InvocationDecodeResult,
  InvocationRejection,
} from '@/sdk/domain/ports/in/invocation-adapter';

/**
 * The result a Lambda returns to API Gateway HTTP API (v2): a status code,
 * the headers, and a JSON body.
 */
export interface LambdaProxyResult {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

/**
 * What one HTTP invocation needs to be completed, captured by `decode` and
 * carried to `complete` in the values they exchange. The adapter keeps
 * nothing on `this`, so two overlapping requests never see each other's data.
 */
export interface HttpApiCompletionMeta {
  readonly requestId: string;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
}

interface WaldeEnvelope<T> {
  metadata: Record<string, unknown>;
  payload: T;
}

/**
 * Headers attached to every response. Mirrors `WaldeDevServer.writeJsonResponse`
 * exactly so local (dev server) and remote (Lambda) behaviour are identical.
 *
 * `Content-Type: application/json` is load-bearing: API Gateway HTTP API v2
 * defaults the response content-type to `text/plain` when the Lambda returns
 * no headers, and CloudFront passes that header through verbatim. The SDK's
 * `CoreHttpRequestHandler` only JSON-parses the body when the response
 * content-type includes `application/json`; any other content-type is
 * returned as a raw string, which then fails the `'payload' in response`
 * check in `CloudApiCallFuture.resolve()` and surfaces as
 * `err('Invalid cloud API response: missing payload')`.
 */
export const HTTP_API_RESPONSE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  // Answers to authenticated GET requests must never be kept by a browser
  // or an intermediary.
  'Cache-Control': 'no-store',
});

const MALFORMED_BODY_MESSAGE = 'Invalid JSON body';

function successEnvelope<T>(payload: T): WaldeEnvelope<T> {
  return { payload, metadata: {} };
}

function errorEnvelope(message: string): WaldeEnvelope<Record<string, never>> {
  return { payload: {}, metadata: { error: message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The identifier the whole invocation is logged under: the request id API
 * Gateway assigns, or a local one for the synthetic event the dev server
 * builds (which carries a route key and no request id).
 */
function correlationIdOf(event: Record<string, unknown>): string {
  const requestContext = isRecord(event.requestContext) ? event.requestContext : undefined;
  const requestId = stringOf(requestContext?.requestId);
  if (requestId !== '') {
    return requestId;
  }
  if (typeof event.routeKey === 'string') {
    return `local-${Date.now()}`;
  }
  return 'unknown';
}

/**
 * Whether `rawEvent` is an API Gateway HTTP API (v2) event, or a bare
 * `{ body }` object: the shape a handler is also invoked with directly.
 */
export function isApiGatewayV2Event(rawEvent: unknown): boolean {
  if (!isRecord(rawEvent)) {
    return false;
  }
  if (isRecord(rawEvent.requestContext) && isRecord(rawEvent.requestContext.http)) {
    return true;
  }
  if (typeof rawEvent.routeKey === 'string') {
    return true;
  }
  return Object.prototype.hasOwnProperty.call(rawEvent, 'body');
}

/**
 * Reads one API Gateway v2 event into the normalized invocation. The request
 * body is the input, verbatim: a raw JSON document, never a Walde envelope.
 * A body that is absent, null or empty is `undefined`; a body that is not a
 * string, or not JSON, is a malformed payload — and even then the event and
 * the completion metadata are extracted, so the refusal can be answered on
 * the request that caused it.
 */
export function decodeApiGatewayV2Event(rawEvent: unknown): InvocationDecodeResult<HttpApiTriggerSource, HttpApiCompletionMeta> {
  const event = (isRecord(rawEvent) ? rawEvent : {}) as Record<string, unknown>;
  const requestContext = isRecord(event.requestContext) ? event.requestContext : undefined;
  const http = isRecord(requestContext?.http) ? requestContext.http : undefined;
  const method = stringOf(http?.method);
  const path = stringOf(http?.path) !== '' ? stringOf(http?.path) : stringOf(event.rawPath);
  const requestId = stringOf(requestContext?.requestId);
  const headers: Record<string, string> = {};
  if (isRecord(event.headers)) {
    for (const [name, value] of Object.entries(event.headers)) {
      headers[name] = stringOf(value);
    }
  }

  const source: HttpApiTriggerSource = {
    kind: 'http-api',
    method,
    path,
    requestId,
    sourceIp: stringOf(http?.sourceIp),
    userAgent: stringOf(http?.userAgent),
  };
  const invocationEvent: TaskInvocationEvent<HttpApiTriggerSource> = Object.freeze({
    id: correlationIdOf(event),
    occurredAt: new Date().toISOString(),
    source: Object.freeze(source),
  });
  const completionMeta: HttpApiCompletionMeta = Object.freeze({
    requestId: invocationEvent.id,
    method,
    path,
    headers: Object.freeze(headers),
  });

  const rawBody = event.body;
  if (rawBody === undefined || rawBody === null || rawBody === '') {
    return {
      ok: true,
      invocation: { event: invocationEvent, input: undefined },
      completionMeta,
    };
  }

  const rejection = (message: string): InvocationRejection => ({ reason: 'malformed-payload', message });
  if (typeof rawBody !== 'string') {
    return { ok: false, event: invocationEvent, rejection: rejection(MALFORMED_BODY_MESSAGE), completionMeta };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, event: invocationEvent, rejection: rejection(MALFORMED_BODY_MESSAGE), completionMeta };
  }

  const invocation: TaskInvocation<unknown, HttpApiTriggerSource> = { event: invocationEvent, input: parsed };
  return { ok: true, invocation, completionMeta };
}

/**
 * Translates an outcome into the HTTP response the frontend's cloud API
 * client expects. The response is always the standard envelope: `200` with
 * the output as the payload, `400` for an input the schema refused, `401`
 * for a caller without a valid session, `403` for a caller the `auth` rule or
 * the handler refuses, and `500` for a misconfigured task or a handler that threw. Every branch is
 * spelled out, so an outcome kind added later fails to compile here instead
 * of answering a wrong status.
 */
export function completeHttpApiOutcome(
  params: InvocationCompletionParams<HttpApiTriggerSource, HttpApiCompletionMeta>,
): LambdaProxyResult {
  const { outcome } = params;
  const respond = (
    statusCode: number,
    body: WaldeEnvelope<unknown>,
    extraHeaders: Readonly<Record<string, string>> = {},
  ): LambdaProxyResult => ({
    statusCode,
    headers: { ...HTTP_API_RESPONSE_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  });

  if (outcome.kind === 'succeeded') {
    return respond(200, successEnvelope(outcome.output));
  }
  if (outcome.kind === 'rejected') {
    return respond(400, errorEnvelope(outcome.message));
  }
  if (outcome.kind === 'unauthenticated') {
    return respond(401, errorEnvelope(outcome.message), { 'WWW-Authenticate': 'Bearer' });
  }
  if (outcome.kind === 'forbidden') {
    return respond(403, errorEnvelope(outcome.message));
  }
  if (outcome.kind === 'misconfigured') {
    return respond(500, errorEnvelope(outcome.message));
  }
  if (outcome.kind === 'failed') {
    return respond(500, errorEnvelope(outcome.message));
  }
  throw new Error(`Unknown task execution outcome kind: ${String((outcome as TaskExecutionOutcome<unknown>).kind)}`);
}

/**
 * The adapter of the `http-api` trigger: the only transport a Task is
 * reached through today. It owns every HTTP and API Gateway concept of the
 * runtime — the v2 event shape, the raw-body contract, the response envelope
 * and its headers — so the runtime itself stays free of them. It holds no
 * state: `decode` hands the event and the completion metadata of one
 * invocation to `complete` in the values they exchange.
 */
export class HttpApiInvocationAdapter
  implements IInvocationAdapter<HttpApiTriggerSource, LambdaProxyResult, HttpApiCompletionMeta>
{
  readonly triggerKind = 'http-api' as const;

  canHandle(rawEvent: unknown): boolean {
    return isApiGatewayV2Event(rawEvent);
  }

  decode(rawEvent: unknown): InvocationDecodeResult<HttpApiTriggerSource, HttpApiCompletionMeta> {
    return decodeApiGatewayV2Event(rawEvent);
  }

  complete(params: InvocationCompletionParams<HttpApiTriggerSource, HttpApiCompletionMeta>): LambdaProxyResult {
    return completeHttpApiOutcome(params);
  }
}
