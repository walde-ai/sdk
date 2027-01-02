import { WaldeAuthenticationError, WaldeNetworkError, WaldeSystemError, WaldeValidationError } from '@/sdk/domain/errors';

/** The body of a refusal in the form of the platform's API. */
interface AdminErrorBody {
  readonly metadata?: { readonly error?: string };
}

interface FailedAnswer {
  readonly statusCode: number;
  readonly statusMessage: string;
  readonly response: AdminErrorBody | null;
  readonly url: string;
  /** Present when the answer carried a `Retry-After`. */
  readonly retryAfterSeconds?: number;
}

/**
 * The error of a failing answer of the admin API, by its status and with the
 * message that the server sent. An error that comes from no answer, such as a
 * lost connection, stays as it is.
 */
export function toAdminHttpError(error: unknown, path: string): unknown {
  if (!(error instanceof WaldeNetworkError) || typeof error.details?.statusCode !== 'number') {
    return error;
  }
  const { statusCode, statusMessage, response, url, retryAfterSeconds } = error.details;
  return errorOfStatus({
    statusCode: Number(statusCode),
    statusMessage: typeof statusMessage === 'string' && statusMessage !== '' ? statusMessage : 'Unknown error',
    response: (response as AdminErrorBody | null | undefined) || null,
    url: typeof url === 'string' && url !== '' ? url : path,
    ...(typeof retryAfterSeconds === 'number' ? { retryAfterSeconds } : {}),
  });
}

function errorOfStatus(answer: FailedAnswer): Error {
  const { statusCode, statusMessage, response } = answer;
  const details = { ...answer };
  const serverMessage = response?.metadata?.error;

  if (statusCode === 401) {
    return new WaldeAuthenticationError(
      serverMessage || 'Authentication required. Please login first.',
      details
    );
  }

  if (statusCode === 403) {
    return new WaldeAuthenticationError(
      serverMessage || 'Access denied. You do not have permission to perform this action.',
      details
    );
  }

  if (statusCode >= 500) {
    return new WaldeSystemError(
      serverMessage || `Server error ${statusCode}: ${statusMessage}`,
      undefined,
      details
    );
  }

  if (statusCode >= 400) {
    return new WaldeValidationError(
      serverMessage || `Request failed with status ${statusCode}`,
      details
    );
  }

  return new WaldeNetworkError(`HTTP ${statusCode}: ${statusMessage}`, undefined, details);
}
