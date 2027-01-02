import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { WaldeCaseError, WaldeSystemError } from '@/sdk/domain/errors';
import type { StepCaseFileUpload } from '@/sdk/domain/ports/out/step-case-files';
import { HttpStepCaseFilesFactory } from '../http-step-case-files';

const ROUTE = 'https://api.walde.example/v1/workflow-steps/case-files';
const TOKEN = 'secret-token';
const STORAGE = 'https://storage.example/cases';
const body = new TextEncoder().encode('one');
const FILE: StepCaseFileUpload = {
  name: 'invoice.pdf',
  contentType: 'application/pdf',
  sizeBytes: 3,
  sha256: createHash('sha256').update(body).digest('hex'),
  body,
};
const STORED = { id: 'file-1', name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 3, attachedAt: '2026-12-23T10:00:00.000Z', author: { kind: 'engine' } };

type Reply = (init: RequestInit) => Response | Promise<Response>;
const json = (status: number, value: unknown): Reply => () => new Response(JSON.stringify(value), { status });
const target = (n: number): Reply =>
  json(200, { payload: { kind: 'upload', fileId: 'file-1', target: { method: 'POST', url: `${STORAGE}?${n}`, fields: { key: 'staged', policy: `signed-${n}` }, expiresAt: '2026-12-23T10:10:00.000Z' } } });
const opened = (n: number): Reply =>
  json(200, { payload: { file: STORED, target: { url: `${STORAGE}/file?signature=${n}`, expiresAt: '2026-12-23T10:05:00.000Z' } } });
const stored: Reply = () => new Response(null, { status: 204 });
const contents: Reply = () => new Response(body);
const status = (code: number): Reply => () => new Response('<Error/>', { status: code });
const denied = (code: string): Reply => () => new Response(`<Error><Code>${code}</Code><AWSAccessKeyId>ASIASECRET</AWSAccessKeyId></Error>`, { status: 403 });
const unreachable: Reply = () => { throw new TypeError(`fetch failed for ${STORAGE}`); };

function filesOver(replies: readonly Reply[], signal: AbortSignal = new AbortController().signal) {
  const queue = [...replies];
  const calls: { readonly url: string; readonly init: RequestInit }[] = [];
  const pauses: number[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const reply = queue.shift();
    if (reply === undefined) {
      throw new Error('one request too many');
    }
    return await reply(init);
  });
  const pause = async (ms: number): Promise<void> => void pauses.push(ms);
  const factory = new HttpStepCaseFilesFactory({ fetchImpl: fetchImpl as unknown as typeof fetch, pause });
  return { files: factory.create({ access: { url: ROUTE, token: TOKEN }, signal }), calls, pauses };
}

describe('HttpStepCaseFiles.upload', () => {
  it('asks for a target with the hash, and posts the file as the last field of its form', async () => {
    const { files, calls } = filesOver([target(1), stored]);
    expect(await files.upload(FILE)).toEqual({ kind: 'uploaded', fileId: 'file-1' });
    const [asked, posted] = calls;
    expect([asked.url, asked.init.method, asked.init.headers]).toEqual([ROUTE, 'POST', { 'Authorization': `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }]);
    expect(JSON.parse(asked.init.body as string)).toEqual({ op: 'start-upload', name: 'invoice.pdf', contentType: 'application/pdf', size: 3, sha256: FILE.sha256 });
    expect([posted.url, posted.init.method, posted.init.headers]).toEqual([`${STORAGE}?1`, 'POST', undefined]);
    const fields = [...(posted.init.body as FormData).entries()];
    expect(fields.slice(0, -1)).toEqual([['key', 'staged'], ['policy', 'signed-1']]);
    const [name, file] = fields.at(-1)!;
    expect([name, (file as Blob).type, await (file as Blob).text()]).toEqual(['file', 'application/pdf', 'one']);
  });

  it('uploads nothing when the case has the file', async () => {
    const { files, calls } = filesOver([json(200, { payload: { kind: 'attached', file: STORED } })]);
    expect(await files.upload(FILE)).toEqual({ kind: 'attached', fileId: 'file-1' });
    expect(calls).toHaveLength(1);
  });

  it('tries each request three times, too many requests included', async () => {
    const { files, calls, pauses } = filesOver([status(429), unreachable, target(1), status(503), unreachable, stored]);
    expect(await files.upload(FILE)).toMatchObject({ kind: 'uploaded' });
    expect(calls).toHaveLength(6);
    expect(pauses).toEqual([500, 1_500, 500, 1_500]);
  });

  it('waits while S3 does not know the key of a new session', async () => {
    const { files, pauses } = filesOver([target(1), ...Array.from({ length: 4 }, () => denied('InvalidAccessKeyId')), stored]);
    await files.upload(FILE);
    expect(pauses).toEqual([500, 1_000, 2_000, 3_000]);
  });

  it.each(['AccessDenied', 'ExpiredToken', 'SignatureDoesNotMatch'])('asks once for a new target after %s', async (code) => {
    const renewed = filesOver([target(1), denied(code), target(2), stored]);
    await renewed.files.upload(FILE);
    expect(renewed.calls.map(({ url }) => url)).toEqual([ROUTE, `${STORAGE}?1`, ROUTE, `${STORAGE}?2`]);
    await expect(filesOver([target(1), denied(code), target(2), denied(code)]).files.upload(FILE)).rejects.toThrow(
      new WaldeSystemError('The file "invoice.pdf" could not be uploaded: the storage no longer took the address.', undefined),
    );
  });

  it.each([
    [400, 'invalid-file'],
    [409, 'too-many-files'],
    [409, 'upload-limit'],
    [409, 'step-ended'],
  ])('answers the refusal %i case/%s of the platform as it is, at once', async (code, reason) => {
    const { files, calls } = filesOver([json(code, { message: `case/${reason}: The sentence.` })]);
    const error = await files.upload(FILE).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(WaldeCaseError);
    expect(error).toMatchObject({ reason, message: 'The sentence.' });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['a token that is not valid', [json(401, { message: 'Unauthorized' })], 'Walde answered 401'],
    ['an answer without its payload', [json(200, {})], 'Walde answered 200'],
    ['an answer that is no JSON', [status(404)], 'Walde answered 404'],
    ['a platform that fails three times', [status(500), status(502), status(429)], 'Walde answered 429'],
    ['a platform that does not answer', [unreachable, unreachable, unreachable], 'Walde did not answer'],
    ['a storage that fails three times', [target(1), status(500), unreachable, status(503)], 'the storage answered 503'],
    ['a storage that does not answer', [target(1), unreachable, unreachable, unreachable], 'the storage did not answer'],
  ])('is a system error after %s, and names neither an address nor the token', async (_, replies, cause) => {
    const error = await filesOver(replies).files.upload(FILE).catch((thrown: unknown) => thrown) as WaldeSystemError;
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe(`The file "invoice.pdf" could not be uploaded: ${cause}.`);
    const written = [error.message, error.stack, error.cause?.message, error.cause?.stack, JSON.stringify(error)].join('\n');
    expect(written).not.toMatch(/https:|secret|ASIA/);
  });

  it('ends when the signal of the run fires, during a request and during a pause', async () => {
    for (const waitsIn of ['request', 'pause'] as const) {
      const run = new AbortController();
      const hangs: Reply = (init) => new Promise((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error));
        run.abort(new DOMException('The run reached its time limit', 'TimeoutError'));
      });
      const fails: Reply = () => { run.abort(new DOMException('The run reached its time limit', 'TimeoutError')); return new Response(null, { status: 503 }); };
      const { files, calls } = filesOver([target(1), waitsIn === 'request' ? hangs : fails], run.signal);
      await expect(files.upload(FILE)).rejects.toThrow(new WaldeSystemError('The file "invoice.pdf" could not be uploaded: the time of the run was over.', undefined));
      expect(calls).toHaveLength(2);
    }
  });
});

describe('HttpStepCaseFiles.open', () => {
  it('answers the file with its contents', async () => {
    const { files, calls } = filesOver([opened(1), contents]);
    expect(await files.open('file-1')).toEqual({ id: 'file-1', name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 3, body });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ op: 'open', fileId: 'file-1' });
    expect([calls[1].url, calls[1].init.method, calls[1].init.headers]).toEqual([`${STORAGE}/file?signature=1`, 'GET', undefined]);
  });

  it('asks once for a new address, and names a file that the case does not have', async () => {
    const { files } = filesOver([opened(1), denied('AccessDenied'), opened(2), contents]);
    expect((await files.open('file-1')).body).toEqual(body);
    await expect(filesOver([json(404, { message: 'case/file-not-found: This case has no file "file-9".' })]).files.open('file-9')).rejects.toMatchObject({
      reason: 'file-not-found',
      message: 'This case has no file "file-9".',
    });
  });
});
