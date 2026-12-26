import { createHash } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StepOutputUpload, StoredStepInput } from '@/sdk/domain/ports/out/step-payload-transport';
import { HttpStepPayloadTransport } from '../http-step-payload-transport';

const TEXT = '{"città":"Orte"}';
const sha256 = createHash('sha256').update(TEXT).digest('hex');
const INPUT: StoredStepInput = { url: 'https://storage.example/input?signature=secret', sha256, bytes: Buffer.byteLength(TEXT), until: Infinity };
const UPLOAD: StepOutputUpload = {
  form: { url: 'https://storage.example/cases', fields: { key: 'attempt-1/upload-${filename}', policy: 'signed' }, keyPrefix: 'attempt-1/upload-', expiresAt: '2026-12-24T10:45:00.000Z' },
  sha256,
  body: TEXT,
  until: Infinity,
};

/** Storage that gives one answer after the other. */
function storageOf(...answers: readonly (() => Response)[]): { transport: HttpStepPayloadTransport; fetchImpl: ReturnType<typeof vi.fn>; pauses: number[] } {
  const queue = [...answers];
  const pauses: number[] = [];
  const fetchImpl = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => queue.shift()!());
  const pause = async (ms: number): Promise<void> => { pauses.push(ms); };
  return { transport: new HttpStepPayloadTransport({ fetchImpl: fetchImpl as unknown as typeof fetch, pause }), fetchImpl, pauses };
}

const text = (): Response => new Response(TEXT);
const stored = (): Response => new Response(null, { status: 204 });
const refused = (status: number) => (): Response => new Response('<Error/>', { status });
/** What S3 answers with 403, as the contract tests of the file stores have seen it on AWS. */
const denied = (code: string, message: string) => (): Response =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${message}</Message><AWSAccessKeyId>ASIASECRET</AWSAccessKeyId></Error>`, { status: 403 });
const unknownKey = denied('InvalidAccessKeyId', 'The AWS Access Key Id you provided does not exist in our records.');
const expired = denied('AccessDenied', 'Request has expired');
const unreachable = (): never => { throw new TypeError('fetch failed'); };

describe('HttpStepPayloadTransport.download', () => {
  it('answers the text whose hash and size are the ones announced', async () => {
    const { transport, fetchImpl } = storageOf(text);
    expect(await transport.download(INPUT)).toBe(TEXT);
    expect(fetchImpl).toHaveBeenCalledWith(INPUT.url, expect.objectContaining({ method: 'GET' }));
  });

  it('tries three times, a different text included, and then says why without the URL', async () => {
    const other = (): Response => new Response(TEXT.replace('Orte', 'Roma'));
    const recovered = storageOf(unreachable, other, text);
    expect(await recovered.transport.download(INPUT)).toBe(TEXT);
    expect(recovered.pauses).toEqual([200, 400]);

    await expect(storageOf(refused(403), refused(403), refused(403)).transport.download(INPUT)).rejects.toThrow(/^the storage answered 403$/);
    await expect(storageOf(unreachable, unreachable, unreachable).transport.download(INPUT)).rejects.toThrow(/^the storage did not answer$/);
    await expect(storageOf(other, other, other).transport.download(INPUT)).rejects.toThrow(/^the stored text is not the one announced$/);
  });
});

describe('HttpStepPayloadTransport.upload', () => {
  it('posts the form with the key of the hash and the file as its last field', async () => {
    const { transport, fetchImpl } = storageOf(stored);
    await transport.upload(UPLOAD);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const fields = [...(init.body as FormData).entries()];
    expect([url, init.method]).toEqual([UPLOAD.form.url, 'POST']);
    expect(fields.slice(0, -1)).toEqual([['key', `attempt-1/upload-${sha256}.json`], ['policy', 'signed']]);
    expect(fields.at(-1)![0]).toBe('file');
    expect(await (fields.at(-1)![1] as Blob).text()).toBe(TEXT);
  });

  it('tries three times, and throws when no try worked', async () => {
    const recovered = storageOf(refused(503), unreachable, stored);
    await recovered.transport.upload(UPLOAD);
    expect(recovered.fetchImpl).toHaveBeenCalledTimes(3);

    const lost = storageOf(refused(503), refused(503), refused(503), stored);
    await expect(lost.transport.upload(UPLOAD)).rejects.toThrow('the storage answered 503');
    expect(lost.fetchImpl).toHaveBeenCalledTimes(3);
  });
});

describe('HttpStepPayloadTransport and a link whose key is new', () => {
  const UNKNOWN_KEY = /^the storage does not know the key of the link yet$/;
  const PAUSES = [500, 1_000, 2_000, 3_000, 4_000, 4_500, 5_000];
  const times = (count: number, answer: () => Response): (() => Response)[] => new Array<() => Response>(count).fill(answer);

  it('waits up to 20 seconds, with growing pauses, until S3 knows the key', async () => {
    const download = storageOf(...times(7, unknownKey), text);
    expect(await download.transport.download(INPUT)).toBe(TEXT);
    expect(download.pauses).toEqual(PAUSES);

    const upload = storageOf(...times(3, unknownKey), stored);
    await upload.transport.upload(UPLOAD);
    expect(upload.pauses).toEqual(PAUSES.slice(0, 3));
  });

  it('gives up after that, and says why without a word of the answer', async () => {
    const { transport, fetchImpl } = storageOf(...times(9, unknownKey));
    await expect(transport.download(INPUT)).rejects.toThrow(UNKNOWN_KEY);
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });

  it('keeps the three tries for every other failure, before and after S3 knows the key', async () => {
    const { transport, pauses } = storageOf(refused(503), unknownKey, unknownKey, unreachable, text);
    expect(await transport.download(INPUT)).toBe(TEXT);
    expect(pauses).toEqual([200, 500, 1_000, 400]);

    const lost = storageOf(refused(503), unknownKey, refused(503), refused(503), text);
    await expect(lost.transport.download(INPUT)).rejects.toThrow(/^the storage answered 503$/);
  });

  it('does not wait for a link that has expired', async () => {
    const { transport, pauses } = storageOf(...times(3, expired), text);
    await expect(transport.download(INPUT)).rejects.toThrow(/^the storage answered 403$/);
    expect(pauses).toEqual([200, 400]);
  });
});

describe('HttpStepPayloadTransport and the time that is left', () => {
  const NOW = Date.parse('2026-12-24T10:00:00.000Z');
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Storage that never answers: a request ends when its own signal ends it. */
  function silentStorage(): { transport: HttpStepPayloadTransport; limits: number[] } {
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      limits.push(ms);
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('too slow', 'TimeoutError')), ms);
      return controller.signal;
    });
    const fetchImpl = async (_url: string, { signal }: RequestInit): Promise<Response> =>
      await new Promise((_resolve, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason as Error)); });
    const pause = async (ms: number): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, ms); }); };
    return { transport: new HttpStepPayloadTransport({ fetchImpl: fetchImpl as unknown as typeof fetch, pause }), limits };
  }

  async function endOf(transfer: Promise<unknown>): Promise<{ afterMs: number; message: string }> {
    const ended = transfer.then(() => { throw new Error('The transfer worked'); }, (error: Error) => ({ afterMs: Date.now() - NOW, message: error.message }));
    await vi.runAllTimersAsync();
    return await ended;
  }

  it('gives each try 20 seconds when nothing limits the task', async () => {
    const { transport, limits } = silentStorage();
    expect(await endOf(transport.download(INPUT))).toEqual({ afterMs: 60_600, message: 'the storage did not answer' });
    expect(limits).toEqual([20_000, 20_000, 20_000]);
  });

  it('cuts a try to the time that is left, and begins none after it', async () => {
    const short = silentStorage();
    expect(await endOf(short.transport.download({ ...INPUT, until: NOW + 2_750.5 }))).toEqual({ afterMs: 2_750, message: 'the storage did not answer' });
    expect(short.limits).toEqual([2_750]);

    vi.setSystemTime(NOW);
    const longer = silentStorage();
    expect(await endOf(longer.transport.upload({ ...UPLOAD, until: NOW + 25_000 }))).toEqual({ afterMs: 25_000, message: 'the storage did not answer' });
    expect(longer.limits).toEqual([20_000, 4_800]);
  });

  it('does not wait for a new key beyond the time that is left', async () => {
    let sent = 0;
    const fetchImpl = async (): Promise<Response> => {
      sent += 1;
      return unknownKey();
    };
    const pause = async (ms: number): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, ms); }); };
    const transport = new HttpStepPayloadTransport({ fetchImpl: fetchImpl as unknown as typeof fetch, pause });
    expect(await endOf(transport.download({ ...INPUT, until: NOW + 3_000 }))).toEqual({ afterMs: 1_500, message: 'the storage does not know the key of the link yet' });
    expect(sent).toBe(3);
  });

  it('sends nothing when no time is left', async () => {
    const { transport, limits } = silentStorage();
    for (const until of [NOW, NOW - 1, NOW + 0.5]) {
      expect((await endOf(transport.upload({ ...UPLOAD, until }))).message).toBe('no time was left');
    }
    expect(limits).toEqual([]);
  });
});
