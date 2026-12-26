import { createHash } from 'node:crypto';

import type { IStepPayloadTransport, StepOutputUpload, StoredStepInput, TransferLimit } from '@/sdk/domain/ports/out/step-payload-transport';
import { UNKNOWN_KEY_PAUSES_MS, UnknownKeyError, isUnknownKeyAnswer } from '@/sdk/infra/adapters/unknown-storage-key';

/** The pauses between the three tries. */
const PAUSES_MS: readonly number[] = [200, 400];
const TRY_TIMEOUT_MS = 20_000;

export interface HttpStepPayloadTransportDependencies {
  readonly fetchImpl: typeof fetch;
  readonly pause: (ms: number) => Promise<void>;
}

type Send = (url: string, init: RequestInit) => Promise<Buffer>;

/**
 * Reads the input of a step from a presigned URL and posts its output with a
 * presigned form, each in three tries, and waits beside them while S3 does
 * not know the key of the link. Neither goes on after its limit, so that a storage
 * that does not answer cannot take the time in which the runtime reports what
 * happened.
 */
export class HttpStepPayloadTransport implements IStepPayloadTransport {
  constructor(private readonly deps: HttpStepPayloadTransportDependencies) {}

  async download(input: StoredStepInput): Promise<string> {
    return await this.repeat(input, async (send) => {
      const content = await send(input.url, { method: 'GET' });
      if (content.byteLength !== input.bytes || createHash('sha256').update(content).digest('hex') !== input.sha256) {
        throw new Error('the stored text is not the one announced');
      }
      return content.toString('utf8');
    });
  }

  async upload(input: StepOutputUpload): Promise<void> {
    const { form, sha256, body } = input;
    await this.repeat(input, async (send) => {
      const fields = new FormData();
      for (const [name, value] of Object.entries({ ...form.fields, key: `${form.keyPrefix}${sha256}.json` })) {
        fields.append(name, value);
      }
      // S3 ignores every field after the file.
      fields.append('file', new Blob([body], { type: 'application/json' }));
      await send(form.url, { method: 'POST', body: fields });
    });
  }

  private async repeat<T>({ until }: TransferLimit, attempt: (send: Send) => Promise<T>): Promise<T> {
    const pauses = PAUSES_MS.values();
    const unknownKeyPauses = UNKNOWN_KEY_PAUSES_MS.values();
    for (;;) {
      const timeoutMs = Math.floor(Math.min(TRY_TIMEOUT_MS, until - Date.now()));
      if (timeoutMs <= 0) {
        throw new Error('no time was left');
      }
      try {
        return await attempt(async (url, init) => await this.send(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }));
      } catch (error) {
        const next = (error instanceof UnknownKeyError ? unknownKeyPauses : pauses).next();
        if (next.done === true || Date.now() + next.value >= until) {
          throw error;
        }
        await this.deps.pause(next.value);
      }
    }
  }

  /** The body of a successful answer. An error of `fetch` can name the URL, and the answer of S3 the key, so neither gets into an error. */
  private async send(url: string, init: RequestInit): Promise<Buffer> {
    let response: Response;
    let content: Buffer;
    try {
      response = await this.deps.fetchImpl(url, init);
      content = Buffer.from(await response.arrayBuffer());
    } catch {
      throw new Error('the storage did not answer');
    }
    if (isUnknownKeyAnswer({ status: response.status, content })) {
      throw new UnknownKeyError();
    }
    if (!response.ok) {
      throw new Error(`the storage answered ${response.status}`);
    }
    return content;
  }
}
