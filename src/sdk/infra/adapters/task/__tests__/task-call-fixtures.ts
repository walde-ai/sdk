import type { TaskCallDependencies } from '../post-to-walde';

export const ENDPOINT = 'https://api.walde.example';

export type Reply = (init: RequestInit) => Response | Promise<Response>;

export interface SentRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly init: RequestInit;
}

export const json = (status: number, value: unknown): Reply => () => new Response(JSON.stringify(value), { status });
export const text = (status: number, value: string): Reply => () => new Response(value, { status });
/** A connection that broke, with an error that repeats what was sent. */
export const unreachable: Reply = () => {
  throw Object.assign(new TypeError('fetch failed for Bearer secret-token'), { cause: Object.assign(new Error('secret-token'), { code: 'ECONNRESET' }) });
};
/** Answers nothing until the request is given up. */
export const silent: Reply = async ({ signal }) => await new Promise<Response>((_, reject) => {
  signal!.addEventListener('abort', () => reject(signal!.reason as Error), { once: true });
});

/** The network of a task: it answers these replies one after the other, on a clock that moves only in a pause. */
export function network(replies: readonly Reply[], limits: Partial<TaskCallDependencies['limits']> = {}) {
  const queue = [...replies];
  const sent: SentRequest[] = [];
  const pauses: number[] = [];
  const clock = { ms: Date.parse('2026-12-24T10:00:00.000Z') };
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    const { body } = init;
    sent.push({ url, headers: init.headers as SentRequest['headers'], body: typeof body === 'string' ? JSON.parse(body) : body, init });
    const reply = queue.shift();
    if (reply === undefined) {
      throw new Error('one request too many');
    }
    return await reply(init);
  };
  const dependencies: TaskCallDependencies = {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    pause: async (ms, signal) => {
      signal.throwIfAborted();
      pauses.push(ms);
      clock.ms += ms;
    },
    now: () => new Date(clock.ms),
    limits: { requestMs: 1_000, operationMs: 2_000, ...limits },
  };
  return { dependencies, sent, pauses, clock, left: () => queue.length };
}
