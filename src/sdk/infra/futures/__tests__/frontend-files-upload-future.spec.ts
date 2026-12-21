import { describe, expect, it } from 'vitest';

import { WaldeFilesError, WaldeNetworkError, WaldeUnexpectedError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';
import { FetchFilesUploadTransport, POST_TARGET_FAILURES } from '@/sdk/infra/adapters/files/fetch-files-upload-transport';
import { FrontendFilesUploader } from '../frontend-files-upload-future';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const TARGET: WaldeUploadTarget = {
  path: 'u/1.png',
  method: 'POST',
  url: 'https://storage.example/',
  fields: { key: 'public/avatars/u/1.png', 'Content-Type': 'image/png', Policy: 'p' },
  expiresAt: '2026-12-18T10:10:00.000Z',
};

interface Posted {
  readonly url: string;
  readonly init: RequestInit;
}

function uploaderAnswering(answer: () => Promise<Response>, posted: Posted[] = []): FrontendFilesUploader {
  const fetchImpl = (async (url: string, init: RequestInit): Promise<Response> => {
    posted.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  return new FrontendFilesUploader({ transport: new FetchFilesUploadTransport(fetchImpl), now: () => NOW });
}

function s3Error(status: number, code: string, message: string): () => Promise<Response> {
  return async () => new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${message}</Message><RequestId>r</RequestId></Error>`, { status });
}

const FILE = new Blob(['png!'], { type: 'image/png' });

describe('walde.files().upload(target, file)', () => {
  it('posts the fields in their order and the file last as "file", never setting Content-Type, and resolves on 204', async () => {
    const posted: Posted[] = [];
    const result = await uploaderAnswering(async () => new Response(null, { status: 204 }), posted).upload(TARGET, FILE).resolve();
    expect(result.isOk()).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0].url).toBe('https://storage.example/');
    expect(posted[0].init.method).toBe('POST');
    expect(posted[0].init.headers).toBeUndefined();
    const form = posted[0].init.body as FormData;
    expect([...form.keys()]).toEqual(['key', 'Content-Type', 'Policy', 'file']);
    expect(await (form.get('file') as Blob).text()).toBe('png!');
  });

  it('resolves target-expired without a request when expiresAt has passed', async () => {
    const posted: Posted[] = [];
    const expired = { ...TARGET, expiresAt: '2026-12-18T10:00:00.000Z' };
    const refused = (await uploaderAnswering(async () => new Response(null, { status: 204 }), posted).upload(expired, FILE).resolve()).unwrapErr();
    expect((refused as WaldeFilesError).reason).toBe('target-expired');
    expect(posted).toHaveLength(0);
  });

  it.each([
    ['EntityTooLarge', 400, 'Your proposed upload exceeds the maximum allowed size', 'upload-refused'],
    ['EntityTooSmall', 400, 'Your proposed upload is smaller than the minimum allowed size', 'upload-refused'],
    ['AccessDenied', 403, 'Invalid according to Policy: Policy expired.', 'target-expired'],
    ['AccessDenied', 403, 'Invalid according to Policy: Policy Condition failed: ["eq", "$Content-Type", "image/png"]', 'upload-refused'],
    ['SignatureDoesNotMatch', 403, 'The request signature we calculated does not match', 'target-expired'],
    ['InvalidPolicyDocument', 400, 'refused by walde dev', 'upload-refused'],
  ])('maps %s (%i) to %s', async (code, status, message, reason) => {
    const refused = (await uploaderAnswering(s3Error(status, code, message)).upload(TARGET, FILE).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesError);
    expect((refused as WaldeFilesError).reason).toBe(reason);
    expect(refused.message).toContain('"u/1.png"');
  });

  it('maps a bare 403 of walde dev to target-expired and a bare 400 to upload-refused', async () => {
    const forbidden = (await uploaderAnswering(async () => new Response('Forbidden', { status: 403 })).upload(TARGET, FILE).resolve()).unwrapErr();
    expect((forbidden as WaldeFilesError).reason).toBe('target-expired');
    const refused = (await uploaderAnswering(async () => new Response('Bad', { status: 400 })).upload(TARGET, FILE).resolve()).unwrapErr();
    expect((refused as WaldeFilesError).reason).toBe('upload-refused');
    expect(POST_TARGET_FAILURES).toHaveLength(5);
  });

  it('resolves WaldeNetworkError when the request does not reach the storage, and WaldeUnexpectedError for any other answer', async () => {
    const offline = (await uploaderAnswering(async () => { throw new TypeError('Failed to fetch'); }).upload(TARGET, FILE).resolve()).unwrapErr();
    expect(offline).toBeInstanceOf(WaldeNetworkError);
    const broken = (await uploaderAnswering(s3Error(500, 'InternalError', 'We encountered an internal error')).upload(TARGET, FILE).resolve()).unwrapErr();
    expect(broken).toBeInstanceOf(WaldeUnexpectedError);
    expect(broken.message).toContain('HTTP 500 InternalError');
  });

  it('throws WaldeValidationError for something other than an upload target, or an empty file', () => {
    const uploader = uploaderAnswering(async () => new Response(null, { status: 204 }));
    expect(() => uploader.upload({ path: 'a', url: 'u', expiresAt: TARGET.expiresAt } as unknown as WaldeUploadTarget, FILE)).toThrow(WaldeValidationError);
    expect(() => uploader.upload({ ...TARGET, method: 'GET' } as unknown as WaldeUploadTarget, FILE)).toThrow(WaldeValidationError);
    expect(() => uploader.upload(TARGET, new Blob([]))).toThrow(WaldeValidationError);
    expect(() => uploader.upload(TARGET, 'png!' as unknown as Blob)).toThrow(WaldeValidationError);
  });
});
