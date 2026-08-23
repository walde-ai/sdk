import { WaldeApi, WaldeInputSchema } from '@/sdk/domain/entities/api';
import { formatInputIssues } from '@/sdk/infra/lambda/format-input-issues';

export interface LambdaProxyResult {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

interface LambdaProxyLikeEvent {
  body?: string | null;
}

/**
 * API Gateway HTTP API (v2) request context fields this handler logs on every
 * invocation so a request can be traced from CloudFront → API Gateway → here.
 * Kept intentionally narrow: only the fields that identify the request, not
 * the full v2 event shape (which is large and noisy in CloudWatch).
 */
interface ApiGatewayV2RequestContext {
  requestId?: string;
  routeKey?: string;
  apiId?: string;
  stage?: string;
  domainName?: string;
  http?: {
    method?: string;
    path?: string;
    protocol?: string;
    sourceIp?: string;
    userAgent?: string;
  };
}

interface ApiGatewayV2Event extends LambdaProxyLikeEvent {
  requestContext?: ApiGatewayV2RequestContext;
  rawPath?: string;
  routeKey?: string;
}

interface WaldeEnvelope<T> {
  metadata: Record<string, unknown>;
  payload: T;
}

function successEnvelope<T>(payload: T): WaldeEnvelope<T> {
  return { payload, metadata: {} };
}

function errorEnvelope(message: string): WaldeEnvelope<Record<string, never>> {
  return { payload: {}, metadata: { error: message } };
}

/**
 * Headers attached to every response. Mirrors `WaldeDevServer.writeJsonResponse`
 * exactly so local (dev server) and remote (Lambda) behaviour are identical —
 * diverging here is the same class of bug that surfaced across #939-#940
 * (request-body contract) and the cloud API 'missing payload' failure
 * (response content-type contract).
 *
 * `Content-Type: application/json` is load-bearing: API Gateway HTTP API v2
 * defaults the response content-type to `text/plain` when the Lambda returns
 * no headers, and CloudFront passes that header through verbatim. The SDK's
 * `CoreHttpRequestHandler` only JSON-parses the body when the response
 * content-type includes `application/json` (see
 * `packages/sdk/src/sdk/infra/adapters/http-request-handler.ts`); any other
 * content-type is returned as a raw string, which then fails the
 * `'payload' in response` check in `CloudApiCallFuture.resolve()` and surfaces
 * as `err('Invalid cloud API response: missing payload')`. The CORS headers
 * match the dev server so browser callers behave the same locally and remote.
 */
const RESPONSE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

/**
 * Emit one structured JSON line to the Lambda's CloudWatch log group
 * (`/aws/lambda/<function-name>` in the tenant account). Cloud API Lambdas
 * run in the tenant account, so this is the only place in the request path
 * (CloudFront → API Gateway → Lambda) we can instrument from inside the
 * running code; the equivalent control-plane Lambdas log via `Logger`, but
 * the SDK has no injected Logger port, so we write the same shape directly
 * to stdout (which AWS Lambda captures as a log stream unconditionally — no
 * env flag required).
 *
 * The `source: 'walde-cloud-api-lambda'` tag lets the next debug session
 * `grep` CloudWatch across all cloud API log groups to follow one request.
 */
function logInvocation(message: string, fields: Record<string, unknown>): void {
  const entry = {
    timestamp: new Date().toISOString(),
    severity: 'INFO',
    source: 'walde-cloud-api-lambda',
    message,
    ...fields,
  };
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(entry));
}

export class WaldeApiHandler<TInput = unknown, TOutput = unknown> {
  constructor(private readonly api: WaldeApi<TInput, TOutput>) {}

  async handle(rawEvent: unknown): Promise<LambdaProxyResult> {
    const event = rawEvent as ApiGatewayV2Event;
    const requestContext = event?.requestContext;
    const requestCorrelationId =
      requestContext?.requestId ??
      (typeof event?.routeKey === 'string' ? `local-${Date.now()}` : 'unknown');

    logInvocation('Cloud API Lambda invoked', {
      requestId: requestCorrelationId,
      routeKey: event?.routeKey ?? requestContext?.routeKey,
      httpMethod: requestContext?.http?.method,
      httpPath: requestContext?.http?.path ?? event?.rawPath,
      apiId: requestContext?.apiId,
      stage: requestContext?.stage,
      domainName: requestContext?.domainName,
      sourceIp: requestContext?.http?.sourceIp,
      userAgent: requestContext?.http?.userAgent,
      hasBody: event?.body !== undefined && event?.body !== null && event?.body !== '',
    });

    const rawBody = event?.body;

    // The request body IS the handler input, verbatim. Cloud API requests
    // use a raw JSON body (e.g. `{"name":"Walde"}`), NOT a Walde envelope:
    // the SDK client (`CloudApiCallFuture`) posts the input object directly,
    // the local dev server (`WaldeDevServer`) passes the parsed body straight
    // to the handler, and the control-plane API sends raw request bodies
    // (only RESPONSES are enveloped as `{ payload, metadata }`). This handler
    // MUST mirror that contract so local (dev server) and remote (Lambda)
    // behavior are identical — diverging here is exactly the bug that surfaced
    // as the cloud API 500 across #939: extracting a non-existent `.payload`
    // field yielded `undefined`, and `handler(undefined)` then threw
    // `Cannot read properties of undefined (reading 'name')`. See
    // `docs/01-api/03-development.md` for the full root cause.
    let input: TInput;

    if (rawBody === undefined || rawBody === null || rawBody === '') {
      input = undefined as TInput;
    } else {
      if (typeof rawBody !== 'string') {
        logInvocation('Cloud API Lambda rejecting body: not a string', {
          requestId: requestCorrelationId,
          bodyType: typeof rawBody,
        });
        return {
          statusCode: 400,
          headers: RESPONSE_HEADERS,
          body: JSON.stringify(errorEnvelope('Invalid JSON body')),
        };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        logInvocation('Cloud API Lambda rejecting body: invalid JSON', {
          requestId: requestCorrelationId,
        });
        return {
          statusCode: 400,
          headers: RESPONSE_HEADERS,
          body: JSON.stringify(errorEnvelope('Invalid JSON body')),
        };
      }

      input = parsed as TInput;
    }

    // Schema validation sits between the JSON parse and the handler
    // invocation. The wrapped instance's `inputSchema` is read
    // unconditionally: the deploy path is duck-typed (esbuild strips types
    // without checking them), so a handler class that never extended the
    // `WaldeApi` base class could otherwise slip through unvalidated. A
    // wrapped instance without a schema is a developer configuration error.
    const inputSchema = (this.api as { inputSchema?: WaldeInputSchema<TInput> }).inputSchema;

    if (inputSchema === undefined || inputSchema === null) {
      const apiName = this.api.constructor?.name ?? 'WaldeApi';
      logInvocation('Cloud API Lambda rejecting invocation: missing input schema', {
        requestId: requestCorrelationId,
        apiName,
        statusCode: 500,
      });
      return {
        statusCode: 500,
        headers: RESPONSE_HEADERS,
        body: JSON.stringify(
          errorEnvelope(`Cloud API handler ${apiName} is misconfigured: an input schema is required.`)
        ),
      };
    }

    // The safe-parse call executes the user's zod copy (the SDK holds only the
    // structural type), so transforms and defaults apply exactly as the
    // contract file declares them. On failure the handler never runs.
    const parseResult = inputSchema.safeParse(input);

    if (!parseResult.success) {
      const issues = parseResult.error?.issues ?? [];
      const message = formatInputIssues(issues);
      logInvocation('Cloud API Lambda rejecting body: schema validation failed', {
        requestId: requestCorrelationId,
        statusCode: 400,
        issueCount: issues.length,
      });
      return {
        statusCode: 400,
        headers: RESPONSE_HEADERS,
        body: JSON.stringify(errorEnvelope(message)),
      };
    }

    input = parseResult.data as TInput;

    try {
      const output = await this.api.handler(input);
      logInvocation('Cloud API Lambda handler succeeded', {
        requestId: requestCorrelationId,
        statusCode: 200,
      });
      return {
        statusCode: 200,
        headers: RESPONSE_HEADERS,
        body: JSON.stringify(successEnvelope(output)),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logInvocation('Cloud API Lambda handler threw', {
        requestId: requestCorrelationId,
        statusCode: 500,
        errorName: error instanceof Error ? error.name : 'Unknown',
        errorMessage: message,
      });
      return {
        statusCode: 500,
        headers: RESPONSE_HEADERS,
        body: JSON.stringify(errorEnvelope(message)),
      };
    }
  }
}
