import { randomUUID } from 'node:crypto';

import { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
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
const UNREADABLE_BODY_MESSAGE = 'Invalid body';

/** The path a site serves its Cloud APIs under, which CloudFront removes before API Gateway. */
const PUBLIC_API_PATH = '/_walde/api';

/**
 * The message a deployed Task answers for a `500`. A handler's exception and
 * a misconfiguration can carry anything — a database URL with its password,
 * an internal host, a secret's name — and the endpoint is public, so their
 * text stays in the Task's log, under the error id the response names.
 */
export const INTERNAL_ERROR_MESSAGE = 'Internal error';

/**
 * The message a deployed Task answers for a `500` it never ran the handler
 * for, because the Task cannot run as deployed: a required environment entry
 * without a value, an invalid auth rule, a missing input schema. It names no
 * entry, pool, or schema, because the endpoint is public; the reason and the
 * names stay in the Task's log under the error id.
 */
export const MISCONFIGURED_ERROR_MESSAGE = 'Task misconfigured';

/**
 * `metadata.code` of a `500`: `misconfigured` when the Task cannot run as
 * deployed (its owner fixes the site, for example with `walde env set`), and
 * `internal` when the handler ran and failed.
 */
export type TaskErrorCode = 'misconfigured' | 'internal';

/** How the adapter answers a `500`; the default is the deployed, redacted one. */
export interface HttpApiInvocationAdapterOptions {
  /**
   * Whether a `500` carries the error's own message instead of
   * `Internal error` and the error id. Only `walde dev` sets it, so the developer reads the
   * failure in the response as well as in the terminal; a deployed Task never
   * does.
   */
  readonly exposeErrorDetails?: boolean;
  /**
   * Whether the input is the request as it arrived, a `WaldeRawRequest`,
   * instead of its parsed JSON body: set for a task that declares
   * `WaldeInput.rawRequest()`.
   */
  readonly rawRequest?: boolean;
}

function successEnvelope<T>(payload: T): WaldeEnvelope<T> {
  return { payload, metadata: {} };
}

function errorEnvelope(message: string): WaldeEnvelope<Record<string, never>> {
  return { payload: {}, metadata: { error: message } };
}

/**
 * The envelope of a `500`: the error id in every mode, so a caller can quote
 * it and Walde finds the failure's log line (whose `errorId` is that id) with
 * one query; `code`, so a frontend tells a Task that is not configured yet
 * from one that failed; the error's own message only when details are exposed.
 */
function internalErrorEnvelope(
  code: TaskErrorCode,
  message: string,
  errorId: string,
  exposeErrorDetails: boolean,
): WaldeEnvelope<Record<string, never>> {
  const generic = code === 'misconfigured' ? MISCONFIGURED_ERROR_MESSAGE : INTERNAL_ERROR_MESSAGE;
  const error = exposeErrorDetails ? message : `${generic} (error id ${errorId})`;
  return { payload: {}, metadata: { error, errorId, code } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The identifier the whole invocation is logged under, and the error id of a
 * `500`: the request id API Gateway assigns, unique per request, or a random
 * one for an event that carries none (the synthetic event of a test or a
 * direct invocation), so two failures never share an id.
 */
function correlationIdOf(event: Record<string, unknown>): string {
  const requestContext = isRecord(event.requestContext) ? event.requestContext : undefined;
  const requestId = stringOf(requestContext?.requestId);
  if (requestId !== '') {
    return requestId;
  }
  return `invocation-${randomUUID()}`;
}

/**
 * Whether `rawEvent` is an API Gateway HTTP API (v2) event, or a bare
 * `{ body }` object: the shape a handler is also invoked with directly.
 *
 * A record of an AWS event is neither, though it carries a `body` too: the
 * records Lambda delivers from SQS, DynamoDB, Kinesis and S3 all name their
 * `eventSource`. Without this rule the HTTP adapter, first in the registry,
 * would claim every record of a task's queues before the adapter of its
 * trigger is asked.
 */
export function isApiGatewayV2Event(rawEvent: unknown): boolean {
  if (!isRecord(rawEvent)) {
    return false;
  }
  if (typeof rawEvent.eventSource === 'string') {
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

/** What both decoders read of an event: everything but its body and its query string. */
interface HttpInvocationParts {
  readonly event: Record<string, unknown>;
  readonly invocationEvent: TaskInvocationEvent<HttpApiTriggerSource>;
  readonly completionMeta: HttpApiCompletionMeta;
}

function readHttpInvocation(rawEvent: unknown): HttpInvocationParts {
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
  return { event, invocationEvent, completionMeta };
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
  const { event, invocationEvent, completionMeta } = readHttpInvocation(rawEvent);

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
 * Reads one API Gateway v2 event into an invocation whose input is the
 * request as it arrived. The body is never parsed, so nothing is read from it
 * before the handler has checked its signature. The request is the input
 * alone and never part of the trigger source, because the runtime logs the
 * source of every invocation.
 */
export function decodeRawApiGatewayV2Event(rawEvent: unknown): InvocationDecodeResult<HttpApiTriggerSource, HttpApiCompletionMeta> {
  const { event, invocationEvent, completionMeta } = readHttpInvocation(rawEvent);
  const { body } = event;
  if (body !== undefined && body !== null && typeof body !== 'string') {
    return {
      ok: false,
      event: invocationEvent,
      rejection: { reason: 'malformed-payload', message: UNREADABLE_BODY_MESSAGE },
      completionMeta,
    };
  }
  const input = new WaldeRawRequest({
    method: completionMeta.method,
    path: publicPathOf(completionMeta.path),
    query: stringOf(event.rawQueryString),
    headers: completionMeta.headers,
    body: Buffer.from(body ?? '', event.isBase64Encoded === true ? 'base64' : 'utf8'),
  });
  return { ok: true, invocation: { event: invocationEvent, input }, completionMeta };
}

/** The path the sender called: without the query string, and with the prefix CloudFront removed. */
function publicPathOf(eventPath: string): string {
  const [path] = eventPath.split('?');
  return path === PUBLIC_API_PATH || path.startsWith(`${PUBLIC_API_PATH}/`) ? path : `${PUBLIC_API_PATH}${path}`;
}

/**
 * Translates an outcome into the HTTP response the frontend's cloud API
 * client expects. The response is always the standard envelope: `200` with
 * the output as the payload, `400` for an input the schema refused, `401`
 * for a caller without a valid session, `403` for a caller the `auth` rule or
 * the handler refuses, and `500` for a misconfigured task (`metadata.code`
 * `misconfigured`) or a handler that threw (`internal`). A `500` never
 * carries the error's text unless `exposeErrorDetails` is set (`walde dev`
 * only): it answers `Task misconfigured` or `Internal error` with the error
 * id, and the runtime has already logged the details under that id. Every branch
 * is spelled out, so an outcome kind added later fails to compile here
 * instead of answering a wrong status.
 */
export function completeHttpApiOutcome(
  params: InvocationCompletionParams<HttpApiTriggerSource, HttpApiCompletionMeta>,
  options: HttpApiInvocationAdapterOptions = {},
): LambdaProxyResult {
  const { outcome } = params;
  const exposeErrorDetails = options.exposeErrorDetails === true;
  const errorId = params.event.id;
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
    return respond(500, internalErrorEnvelope('misconfigured', outcome.message, errorId, exposeErrorDetails));
  }
  if (outcome.kind === 'failed') {
    return respond(500, internalErrorEnvelope('internal', outcome.message, errorId, exposeErrorDetails));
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

  constructor(private readonly options: HttpApiInvocationAdapterOptions = {}) {}

  canHandle(rawEvent: unknown): boolean {
    return isApiGatewayV2Event(rawEvent);
  }

  decode(rawEvent: unknown): InvocationDecodeResult<HttpApiTriggerSource, HttpApiCompletionMeta> {
    return this.options.rawRequest === true ? decodeRawApiGatewayV2Event(rawEvent) : decodeApiGatewayV2Event(rawEvent);
  }

  complete(params: InvocationCompletionParams<HttpApiTriggerSource, HttpApiCompletionMeta>): LambdaProxyResult {
    return completeHttpApiOutcome(params, this.options);
  }
}
