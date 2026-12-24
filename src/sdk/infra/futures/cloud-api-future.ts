import { WaldeCloudApiError, type WaldeError, WaldeNetworkError, toWaldeError } from '@/sdk/domain/errors';
import { CLOUD_API_URL_PREFIX } from '@/sdk/domain/entities/cloud-api-path';
import type { ICloudApiPathSource } from '@/sdk/domain/ports/out/cloud-api-path-source';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import { FrontendHttpClient } from '@/sdk/infra/adapters/frontend-http-client';
import { Future, Result, err, ok } from '@/std';
import type { WaldeApiInput, WaldeApiRegistry } from '@/sdk/domain/entities/api';
import type { IsRawRequestInput } from '@/sdk/domain/entities/raw-request';

const UNAUTHORIZED_CALL_MESSAGE =
  'Unauthorized: a valid session is required to call this API.';

/**
 * Mapped type over WaldeApiRegistry. For each registered key K, exposes a
 * method accepting the registered input type, deeply readonly through
 * `WaldeApiInput` (a call never mutates its input, so `readonly T[]` fits),
 * and returning a CloudApiCallFuture<TOutput> of the unchanged output type.
 *
 * An API whose registered input is a `WaldeRawRequest` has no method: it is for
 * callers outside Walde, which sign their requests.
 *
 * When WaldeApiRegistry is empty (no APIs registered), this type is `{}`.
 */
export type CloudApiFuture = {
  [K in keyof WaldeApiRegistry as IsRawRequestInput<WaldeApiRegistry[K]['input']> extends true ? never : K]: [WaldeApiRegistry[K]['input']] extends [undefined]
    ? (input?: WaldeApiInput<WaldeApiRegistry[K]['input']>) => CloudApiCallFuture<WaldeApiRegistry[K]['output']>
    : (input: WaldeApiInput<WaldeApiRegistry[K]['input']>) => CloudApiCallFuture<WaldeApiRegistry[K]['output']>;
};

interface CloudApiResponse<TOutput> {
  payload: TOutput;
  metadata: Record<string, unknown>;
}

function toKebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

function readMetadata(response: unknown): Record<string, unknown> | undefined {
  if (!response || typeof response !== 'object') {
    return undefined;
  }

  const metadata = (response as { metadata?: unknown }).metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return undefined;
  }
  return metadata as Record<string, unknown>;
}

/**
 * The envelope's failure, when `metadata.error` is a string: the message,
 * `metadata.errorId` when it is a string, and the whole metadata.
 */
function readEnvelopeError(response: unknown, statusCode: number | undefined): WaldeCloudApiError | undefined {
  const metadata = readMetadata(response);
  const error = metadata?.error;
  if (typeof error !== 'string' || error === '') {
    return undefined;
  }
  const errorId = typeof metadata?.errorId === 'string' ? metadata.errorId : undefined;
  return new WaldeCloudApiError(error, { errorId, statusCode, metadata });
}

/** The failure of a call that got no answer the SDK can read, sent or not. */
function unansweredCall(cause: WaldeError): WaldeCloudApiError {
  return new WaldeCloudApiError(cause.message, {}, cause);
}

/**
 * Future for a single cloud API call.
 *
 * `resolve()` answers a failure as its message string, as it always has;
 * `resolveDetailed()` answers the same failure as a `WaldeCloudApiError`
 * that keeps the envelope's `errorId`, the status, and the whole metadata, or
 * the `cause` of a call without an answer. A call whose path cannot be read,
 * or whose token cannot be read or refreshed, fails that way without being
 * sent.
 */
export class CloudApiCallFuture<TOutput> extends Future<TOutput, never> {
  constructor(
    private readonly httpClient: FrontendHttpClient,
    private readonly apiName: string,
    private readonly input: unknown,
    private readonly useGet: boolean,
    private readonly tokenSource: ICloudApiTokenSource,
    private readonly pathSource: ICloudApiPathSource
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<TOutput, string>> {
    const result = await this.resolveDetailed();
    return result.isOk() ? result : err(result.unwrapErr().message);
  }

  async resolveDetailed(): Promise<Result<TOutput, WaldeCloudApiError>> {
    try {
      const kebabName = toKebabCase(this.apiName);
      // Together, so that a first call reads the manifest both need once.
      const [pathResult, tokenResult] = await Promise.all([
        this.pathSource.pathOf(kebabName),
        this.tokenSource.getToken(kebabName),
      ]);
      if (pathResult.isErr()) {
        return err(unansweredCall(pathResult.error));
      }
      const endpoint = `${CLOUD_API_URL_PREFIX}${pathResult.value}`;
      if (tokenResult.isErr()) {
        return err(unansweredCall(tokenResult.error));
      }
      const tokenOption = tokenResult.value;
      const headers = tokenOption.isSome()
        ? { Authorization: `Bearer ${tokenOption.value}` }
        : undefined;
      const response =
        this.useGet
          ? await this.httpClient.get<CloudApiResponse<TOutput>>(endpoint, headers)
          : await this.httpClient.post<CloudApiResponse<TOutput>>(endpoint, this.input, headers);
      const envelopeError = readEnvelopeError(response, undefined);
      if (envelopeError) {
        return err(envelopeError);
      }
      if (response && typeof response === 'object' && 'payload' in response) {
        return ok(response.payload);
      }
      return err(new WaldeCloudApiError('Invalid cloud API response: missing payload'));
    } catch (error) {
      if (error instanceof WaldeNetworkError) {
        const details = error.details;
        const statusCode = typeof details?.statusCode === 'number' ? details.statusCode : undefined;
        const envelopeError = readEnvelopeError(details?.response, statusCode);
        if (envelopeError) {
          return err(envelopeError);
        }
        if (statusCode === 401) {
          return err(new WaldeCloudApiError(UNAUTHORIZED_CALL_MESSAGE, { statusCode }));
        }
        if (statusCode === undefined) {
          return err(unansweredCall(error));
        }
        return err(new WaldeCloudApiError(error.message, { statusCode }));
      }
      return err(unansweredCall(toWaldeError(error)));
    }
  }
}

/**
 * Creates the Proxy-backed runtime object that satisfies the CloudApiFuture
 * mapped type without generating a concrete method per registered API.
 *
 * Any property access returns a function that, when called, returns a
 * CloudApiCallFuture instance.
 */
export function createCloudApiFuture(
  httpClient: FrontendHttpClient,
  tokenSource: ICloudApiTokenSource,
  pathSource: ICloudApiPathSource
): CloudApiFuture {
  return new Proxy({} as CloudApiFuture, {
    get(_target, prop) {
      if (typeof prop !== 'string') {
        return undefined;
      }
      return (...args: unknown[]): CloudApiCallFuture<unknown> => {
        const useGet = args.length === 0;
        const input = useGet ? undefined : args[0];
        return new CloudApiCallFuture<unknown>(httpClient, prop, input, useGet, tokenSource, pathSource);
      };
    },
  });
}

/**
 * Lightweight intermediary grouping cloud-related operations under a single
 * namespace on WaldeFuture. Exposes api() which returns a CloudApiFuture.
 */
export class CloudFuture extends Future<CloudFuture, never> {
  constructor(
    private readonly httpClient: FrontendHttpClient,
    private readonly tokenSource: ICloudApiTokenSource,
    private readonly pathSource: ICloudApiPathSource
  ) {
    super({ parent: undefined as never });
  }

  api(): CloudApiFuture {
    return createCloudApiFuture(this.httpClient, this.tokenSource, this.pathSource);
  }

  async resolve(): Promise<Result<CloudFuture, never>> {
    return ok(this);
  }
}
