import { WaldeConfigurationError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { LOCAL_DEV_CALLER_HEADER, LOCAL_DEV_CALLER_HEADER_VALUE } from '@/sdk/infra/dev/is-local-dev-caller';

import { toAdminHttpError } from './admin-http-error';
import type { ApiClient } from './api-client';
import { CoreHttpRequestHandler, type FetchImplementation } from './http-request-handler';

/** What the server on a port says about itself. An `older` one has an SDK that runs no workflows. */
export type LocalDevProject =
  | { readonly kind: 'older' }
  | { readonly kind: 'project'; readonly root: string; readonly sdkVersion: string; readonly workflows: boolean };

export interface LocalWorkflowsHttpClientParams {
  readonly baseUrl: string;
  readonly port: number;
  readonly fetchImpl: FetchImplementation;
}

const CALLER = { [LOCAL_DEV_CALLER_HEADER]: LOCAL_DEV_CALLER_HEADER_VALUE };

/**
 * The routes of `walde dev` for workflows and cases. They answer in the form
 * of the platform's API, so a refusal becomes the same error as one of a
 * deployed site. No credentials are sent.
 */
export class LocalWorkflowsHttpClient implements Pick<ApiClient, 'post'> {
  private readonly requests: CoreHttpRequestHandler;

  constructor(private readonly params: LocalWorkflowsHttpClientParams) {
    this.requests = new CoreHttpRequestHandler(params.baseUrl, params.fetchImpl);
  }

  async project(): Promise<LocalDevProject> {
    let answer: unknown;
    try {
      answer = await this.requests.get<unknown>('/_walde/dev/project', CALLER);
    } catch (error) {
      if (error instanceof WaldeNetworkError && error.details?.statusCode === 404) {
        return { kind: 'older' };
      }
      throw this.failureOf(error, '/_walde/dev/project');
    }
    const { root, sdkVersion, workflows } = (answer ?? {}) as Readonly<Record<string, unknown>>;
    if (typeof root !== 'string' || typeof sdkVersion !== 'string' || typeof workflows !== 'boolean') {
      throw new WaldeUnexpectedError(`The server on port ${this.params.port} is not walde dev. Pass --port.`, new Error(JSON.stringify(answer).slice(0, 500)));
    }
    return { kind: 'project', root, sdkVersion, workflows };
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    try {
      return (await this.requests.post<{ readonly payload: T }>(path, body, CALLER)).payload;
    } catch (error) {
      throw this.failureOf(error, path);
    }
  }

  private failureOf(error: unknown, path: string): unknown {
    const failure = toAdminHttpError(error, path);
    return failure instanceof WaldeNetworkError
      ? new WaldeConfigurationError(`walde dev is not running on port ${this.params.port}. Start it in this project, or pass --port.`, { port: this.params.port, transportError: failure.message })
      : failure;
  }
}
