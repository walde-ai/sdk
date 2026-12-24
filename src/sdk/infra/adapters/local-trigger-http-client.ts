import { WaldeConfigurationError, WaldeUnexpectedError, WaldeValidationError } from '@/sdk/domain/errors';
import { TriggerRunDocument } from '@/sdk/domain/entities/trigger-run';
import { ILocalTriggerRunner, LocalTriggerRunRequest } from '@/sdk/domain/ports/out/local-trigger-runner';

/** The conventional port of `walde dev`. */
export const LOCAL_DEV_SERVER_PORT = 3001;

/** The prefix of the route of every local trigger: `POST /_walde/dev/triggers/<task>/<triggerId>`. */
export const LOCAL_TRIGGERS_ROUTE_PREFIX = '/_walde/dev/triggers/';

export type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<Response>;

/** What fetch is to the client; a test supplies its own. */
export interface LocalTriggerHttpClientParams {
  readonly baseUrl: string;
  readonly fetchImpl: FetchLike;
}

/** The error document the routes answer with a 404 or a 500: a message, and for a 404 the code of what was not declared. */
export interface RouteErrorDocument {
  readonly error?: unknown;
  readonly code?: unknown;
}

/** What one `POST` to a local route of the dev server answers: the status, the body as text, and the body parsed when it is a JSON object. */
export interface LocalRouteResponse {
  readonly status: number;
  readonly text: string;
  readonly document: Record<string, unknown> | undefined;
}

/** What one request to a local route names: the path, the port, the body, and what the route was asked for. */
export interface LocalRouteRequest {
  /** The path of the route under the base URL, prefix included. */
  readonly path: string;
  readonly port: number;
  /** The body of the `POST`; absent sends none. */
  readonly body?: string;
  /** The headers beside `Content-Type`; a guarded route needs the one of the local commands. */
  readonly headers?: Readonly<Record<string, string>>;
  /** What the route was asked for, as an error message completes it: `the trigger "x" of the task "y"`. */
  readonly subject: string;
}

/** How a refusal of a local route maps onto the SDK's errors: the server's message when it carries one, the details to carry beside its code. */
export interface LocalRouteRefusalMapping {
  /** The message when the server's carries none. */
  readonly fallbackMessage: string;
  /** The details beside the server's code. */
  readonly details?: Readonly<Record<string, unknown>>;
}

/** What the refusal of a local route maps to: the server's own message about the workspace, or the unexpected error of any other status. */
export type LocalRouteFailure = WaldeValidationError | WaldeUnexpectedError;

/**
 * `LocalTriggerHttpClient`: the client of the local routes of the running
 * `walde dev`. `run` delivers a trigger to the dev server's trigger route
 * and answers its document; `post` is the transport under it, which the
 * client of the event route is built over too, so every local route answers
 * a developer the same way.
 *
 * A transport failure — no server listens on the port, or the connection
 * drops — is a configuration error naming the port and the command that
 * starts the server; a 404 is the refusal the server composed about the
 * workspace, a validation error; any other status, or a body that is not
 * the document the route promises, is unexpected.
 */
export class LocalTriggerHttpClient implements ILocalTriggerRunner {
  constructor(private readonly params: LocalTriggerHttpClientParams) {}

  async run(request: LocalTriggerRunRequest): Promise<TriggerRunDocument> {
    const route: LocalRouteRequest = {
      path: `${LOCAL_TRIGGERS_ROUTE_PREFIX}${encodeURIComponent(request.taskName)}/${encodeURIComponent(request.triggerId)}`,
      port: request.port,
      subject: `the trigger "${request.triggerId}" of the task "${request.taskName}"`,
      ...(request.data !== undefined ? { body: JSON.stringify(request.data) } : {}),
    };
    const response = await this.post(route);
    if (response.status !== 200) {
      throw this.refusalOf(response, route, {
        fallbackMessage: `walde dev refuses the trigger "${request.triggerId}" of the task "${request.taskName}".`,
        details: { task: request.taskName, triggerId: request.triggerId },
      });
    }
    const document = response.document;
    if (document === undefined || typeof document.task !== 'string' || typeof document.triggerId !== 'string' || typeof document.outcome !== 'object' || document.outcome === null) {
      throw new WaldeUnexpectedError('walde dev answered a document that is not a trigger run', new Error(response.text));
    }
    return document as unknown as TriggerRunDocument;
  }

  /**
   * Posts a JSON body to one local route of the dev server and answers its
   * status and its document: the transport every local route shares. A
   * transport failure throws the configuration error that names the port,
   * and a body that is not JSON the unexpected error that quotes it.
   */
  async post(request: LocalRouteRequest): Promise<LocalRouteResponse> {
    const url = `${this.params.baseUrl}${request.path}`;
    let response: Response;
    try {
      response = await this.params.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(request.headers ?? {}) },
        ...(request.body !== undefined ? { body: request.body } : {}),
      });
    } catch (error) {
      throw new WaldeConfigurationError(`walde dev is not running on port ${request.port}. Start it with: walde dev`, {
        port: request.port,
        transportError: error instanceof Error ? error.message : String(error),
      });
    }

    const text = await response.text();
    return { status: response.status, text, document: parseRouteDocument(text, response.status, request.subject) };
  }

  /**
   * The error a refusal of a local route maps to: a 404 is the server's own
   * message about the workspace and a 400 the one about the request, both
   * validation errors carrying the server's code and the details given; any
   * other status is unexpected.
   */
  refusalOf(response: LocalRouteResponse, request: LocalRouteRequest, mapping: LocalRouteRefusalMapping): LocalRouteFailure {
    const document = (response.document ?? {}) as RouteErrorDocument;
    if (response.status === 404 || response.status === 400) {
      const code = document.code;
      return new WaldeValidationError(
        typeof document.error === 'string' ? document.error : mapping.fallbackMessage,
        { code: typeof code === 'string' ? code : 'unknown', ...(mapping.details ?? {}) },
      );
    }
    return new WaldeUnexpectedError(
      typeof document.error === 'string' ? document.error : `walde dev answered ${response.status} for ${request.subject}.`,
      new Error(response.text),
    );
  }
}

/** Parses the body of an answer as a JSON object; undefined for an empty body or one that is not an object, and the unexpected error for one that is not JSON. */
export function parseRouteDocument(text: string, status: number, subject: string): Record<string, unknown> | undefined {
  if (text.length === 0) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new WaldeUnexpectedError(
      `walde dev answered ${status} with a body that is not JSON for ${subject}.`,
      new Error(text.slice(0, 500)),
    );
  }
}
