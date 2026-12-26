/** The pauses between the three attempts of a request. */
export const ATTEMPT_PAUSES_MS: readonly number[] = [500, 1_500];

/** How long the calls of a task wait. A Cloud API has 30 seconds in all. */
export interface TaskCallLimits {
  /** For one request. */
  readonly requestMs: number;
  /** For all requests of one operation, or of one exchange. The transfer of a file does not count. */
  readonly operationMs: number;
}

export const TASK_CALL_LIMITS: TaskCallLimits = Object.freeze({ requestMs: 10_000, operationMs: 20_000 });

/** What the calls of a task to Walde need. */
export interface TaskCallDependencies {
  readonly fetchImpl: typeof fetch;
  /** Rejects when the signal fires. */
  readonly pause: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly now: () => Date;
  readonly limits: TaskCallLimits;
}

/** Whether a pause came to its end before the time of the operation did. */
export async function waited(pause: Promise<void>): Promise<boolean> {
  try {
    await pause;
    return true;
  } catch {
    return false;
  }
}

/** What came of a request. */
export type WaldeReply =
  | { readonly kind: 'answered'; readonly status: number; readonly body: Readonly<Record<string, unknown>> }
  /** Nobody answered, or the answer says nothing: Walde may have done what was asked. */
  | { readonly kind: 'unanswered'; readonly why: string };

export interface PostToWaldeInput extends Pick<TaskCallDependencies, 'fetchImpl' | 'limits'> {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** JSON. */
  readonly body: string;
  /** Fires when the time of the operation is over. */
  readonly signal: AbortSignal;
}

/** Sends one request. It follows no redirect, because the request holds a credential. */
export async function postToWalde({ fetchImpl, limits, url, headers, body, signal }: PostToWaldeInput): Promise<WaldeReply> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(limits.requestMs)]),
    });
    const { status } = response;
    if (status >= 500) {
      return { kind: 'unanswered', why: `it answered ${status}` };
    }
    const members = membersIn(await response.text());
    return members === null && status < 300
      ? { kind: 'unanswered', why: 'its answer could not be read' }
      : { kind: 'answered', status, body: members ?? {} };
  } catch (error) {
    return { kind: 'unanswered', why: reasonOf(error) };
  }
}

/** Why no answer came. The message of the error stays here, because it can repeat a header of the request. */
function reasonOf(error: unknown): string {
  const { name, cause } = error instanceof Error ? error : new Error();
  if (name === 'TimeoutError' || name === 'AbortError') {
    return 'it did not answer in time';
  }
  const code: unknown = (cause as { readonly code?: unknown } | undefined)?.code;
  return typeof code === 'string' && /^[A-Z_]+$/.test(code) ? `it could not be reached (${code})` : 'it could not be reached';
}

function membersIn(text: string): Readonly<Record<string, unknown>> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
