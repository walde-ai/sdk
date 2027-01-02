import { WaldeError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';

const REQUEST_FAILED_MESSAGE = 'HTTP request failed';

/** How one `get` treats the browser's HTTP cache; the browser's default when omitted. */
export interface HttpGetOptions {
  /** `no-cache` asks the site whether a stored copy is current before using it. */
  readonly cache?: RequestCache;
}

/**
 * Interface for HTTP request handling
 */
export interface HttpRequestHandler {
  get<T>(endpoint: string, headers?: Record<string, string>, options?: HttpGetOptions): Promise<T>;
  post<T>(endpoint: string, body?: any, headers?: Record<string, string>): Promise<T>;
  put<T>(endpoint: string, body?: any, headers?: Record<string, string>): Promise<T>;
  delete<T>(endpoint: string, headers?: Record<string, string>): Promise<T>;
}

/**
 * HTTP request configuration
 */
export interface HttpRequestConfig {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  endpoint: string;
  body?: any;
  headers?: Record<string, string>;
  cache?: RequestCache;
}

export type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The global fetch as a `FetchImplementation`: the transport of a reader that is given none to inject. */
export function globalFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init);
}

/**
 * The error of a request that got no complete answer: the site could not be
 * reached, or its answer broke off. It carries no `statusCode`, which tells it
 * from a failing answer. An error the injected fetch already classified stays
 * as it is.
 */
function toTransportError(error: unknown, url: string): WaldeError {
  if (error instanceof WaldeError) {
    return error;
  }
  const cause = error instanceof Error ? error : new Error(String(error));
  return new WaldeNetworkError(REQUEST_FAILED_MESSAGE, cause, { url });
}

/** The seconds of a `Retry-After`, as a member of the error's details; none without the header, or for one that holds a date. */
function retryAfterOf({ headers }: Response): { readonly retryAfterSeconds?: number } {
  const value = headers?.get('retry-after') ?? '';
  return /^\d+$/.test(value) ? { retryAfterSeconds: Number(value) } : {};
}

/**
 * Core HTTP request handler implementation. A request without a complete
 * answer and an answer with a failing status throw `WaldeNetworkError`;
 * anything else that fails, such as a body that is not the JSON its content
 * type names, throws `WaldeUnexpectedError`.
 */
export class CoreHttpRequestHandler implements HttpRequestHandler {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchImplementation;

  constructor(baseUrl: string, fetchImpl?: FetchImplementation) {
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async get<T>(endpoint: string, headers?: Record<string, string>, options?: HttpGetOptions): Promise<T> {
    return this.makeRequest<T>({
      method: 'GET',
      endpoint,
      headers,
      cache: options?.cache
    });
  }

  async post<T>(endpoint: string, body?: any, headers?: Record<string, string>): Promise<T> {
    return this.makeRequest<T>({
      method: 'POST',
      endpoint,
      body,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    });
  }

  async put<T>(endpoint: string, body?: any, headers?: Record<string, string>): Promise<T> {
    return this.makeRequest<T>({
      method: 'PUT',
      endpoint,
      body,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    });
  }

  async delete<T>(endpoint: string, headers?: Record<string, string>): Promise<T> {
    return this.makeRequest<T>({
      method: 'DELETE',
      endpoint,
      headers
    });
  }

  private async makeRequest<T>(config: HttpRequestConfig): Promise<T> {
    const url = `${this.baseUrl}${config.endpoint}`;

    try {
      const response = await this.send(url, {
        method: config.method,
        headers: config.headers,
        body: config.body ? JSON.stringify(config.body) : undefined,
        ...(config.cache !== undefined ? { cache: config.cache } : {}),
      });

      if (!response.ok) {
        let parsedResponse = null;
        try {
          const errorBody = await response.text();
          parsedResponse = errorBody ? JSON.parse(errorBody) : null;
        } catch {
          // Response body is not valid JSON — proceed without it
        }

        throw new WaldeNetworkError(
          `HTTP ${response.status}: ${response.statusText} for ${url}`,
          new Error(`HTTP ${response.status}`),
          {
            statusCode: response.status,
            statusMessage: response.statusText,
            url,
            response: parsedResponse,
            ...retryAfterOf(response)
          }
        );
      }

      const data = await this.readBody(response, url);
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        return data ? JSON.parse(data) : (null as T);
      } else {
        return data as T;
      }
    } catch (error) {
      if (error instanceof WaldeNetworkError) {
        throw error;
      }
      throw new WaldeUnexpectedError(REQUEST_FAILED_MESSAGE, error as Error);
    }
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, init);
    } catch (error) {
      throw toTransportError(error, url);
    }
  }

  private async readBody(response: Response, url: string): Promise<string> {
    try {
      return await response.text();
    } catch (error) {
      throw toTransportError(error, url);
    }
  }
}
