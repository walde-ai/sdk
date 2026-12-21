import { describe, expect, it } from 'vitest';

import { WaldeFilesEngineError } from '@/sdk/domain/errors';
import { S3FilesEngine } from '../s3-files-engine';
import type { S3FilesCommands } from '../s3-files-engine';

interface SentCommand {
  readonly name: string;
  readonly input: Record<string, unknown>;
}

function commandsRecording(): S3FilesCommands {
  const command = (name: string) => class {
    readonly name = name;
    constructor(readonly input: Record<string, unknown>) {}
  };
  return {
    PutObjectCommand: command('PutObject'),
    HeadObjectCommand: command('HeadObject'),
    GetObjectCommand: command('GetObject'),
    DeleteObjectCommand: command('DeleteObject'),
    ListObjectsV2Command: command('ListObjectsV2'),
  };
}

function named(name: string, message = name): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

function engineAnswering(answers: ((command: SentCommand) => unknown)[]): { engine: S3FilesEngine; sent: SentCommand[] } {
  const sent: SentCommand[] = [];
  const engine = new S3FilesEngine({
    client: {
      send: async (command: unknown): Promise<unknown> => {
        const recorded = command as SentCommand;
        sent.push({ name: recorded.name, input: recorded.input });
        const answer = answers.shift();
        if (answer === undefined) {
          throw new Error(`no answer for ${recorded.name}`);
        }
        return answer(recorded);
      },
    },
    commands: commandsRecording(),
    bucket: 'site-1-files',
    now: () => new Date('2026-12-18T10:00:00.750Z'),
  });
  return { engine, sent };
}

const LOCATION = { store: 'contract-scans', prefix: 'private/contract-scans/', path: 'tenants/a.pdf' };
const MODIFIED = new Date('2026-12-18T09:00:00.000Z');
const HEAD = { ContentLength: 5, ContentType: 'application/pdf', LastModified: MODIFIED, ETag: '"etag-1"' };

describe('S3FilesEngine', () => {
  it('puts the bytes under private/<store>/<path> with the content type verbatim, answering the clock at the second', async () => {
    const { engine, sent } = engineAnswering([() => ({})]);
    const body = new TextEncoder().encode('hello');
    const file = (await engine.put({ ...LOCATION, body, contentType: 'Application/PDF' })).unwrap();
    expect(sent).toEqual([{ name: 'PutObject', input: { Bucket: 'site-1-files', Key: 'private/contract-scans/tenants/a.pdf', Body: body, ContentType: 'Application/PDF', ContentLength: 5 } }]);
    expect(file).toEqual({ path: 'tenants/a.pdf', size: 5, contentType: 'Application/PDF', modifiedAt: '2026-12-18T10:00:00.000Z' });
  });

  it('gets a file from HeadObject and answers none for NotFound or NoSuchKey', async () => {
    const { engine } = engineAnswering([() => HEAD, () => { throw named('NotFound'); }, () => { throw named('NoSuchKey'); }]);
    expect((await engine.get(LOCATION)).unwrap().isSome()).toBe(true);
    expect((await engine.get(LOCATION)).unwrap().isNone()).toBe(true);
    expect((await engine.get(LOCATION)).unwrap().isNone()).toBe(true);
  });

  it('reads the bytes with IfMatch on the ETag of the HeadObject', async () => {
    const { engine, sent } = engineAnswering([
      () => HEAD,
      () => ({ ContentType: 'application/pdf', Body: { transformToByteArray: async () => new TextEncoder().encode('hello') } }),
    ]);
    const read = (await engine.read({ ...LOCATION, maxBytes: 5 })).unwrap();
    expect(read.isSome() && read.value).toEqual({ outcome: 'loaded', contentType: 'application/pdf', size: 5, body: new TextEncoder().encode('hello') });
    expect(sent[1].input).toEqual({ Bucket: 'site-1-files', Key: 'private/contract-scans/tenants/a.pdf', IfMatch: '"etag-1"' });
  });

  it('answers too-large from the HeadObject alone when the file is over maxBytes', async () => {
    const { engine, sent } = engineAnswering([() => HEAD]);
    const read = (await engine.read({ ...LOCATION, maxBytes: 4 })).unwrap();
    expect(read.isSome() && read.value).toEqual({ outcome: 'too-large', size: 5 });
    expect(sent.map((command) => command.name)).toEqual(['HeadObject']);
  });

  it('starts the read over when the file changes between its metadata and its bytes, three times at most', async () => {
    const changed = (): never => { throw named('PreconditionFailed'); };
    const { engine, sent } = engineAnswering([() => HEAD, changed, () => HEAD, changed, () => HEAD, changed]);
    const refused = (await engine.read({ ...LOCATION, maxBytes: 5 })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesEngineError);
    expect(sent).toHaveLength(6);
  });

  it('deletes the key, and a missing key is not an error', async () => {
    const { engine, sent } = engineAnswering([() => ({})]);
    expect((await engine.delete(LOCATION)).isOk()).toBe(true);
    expect(sent[0]).toEqual({ name: 'DeleteObject', input: { Bucket: 'site-1-files', Key: 'private/contract-scans/tenants/a.pdf' } });
  });

  it('lists under the store prefix and the path prefix, passing the cursor as the continuation token', async () => {
    const { engine, sent } = engineAnswering([
      () => ({
        Contents: [{ Key: 'private/contract-scans/tenants/a.pdf', Size: 5, LastModified: MODIFIED }],
        IsTruncated: true,
        NextContinuationToken: 'token-2',
      }),
      () => ({ IsTruncated: false }),
    ]);
    const first = (await engine.list({ store: 'contract-scans', prefix: 'private/contract-scans/', pathPrefix: 'tenants/', limit: 1, cursor: '' })).unwrap();
    expect(first).toEqual({ items: [{ path: 'tenants/a.pdf', size: 5, modifiedAt: '2026-12-18T09:00:00.000Z' }], nextCursor: 'token-2' });
    expect(sent[0].input).toEqual({ Bucket: 'site-1-files', Prefix: 'private/contract-scans/tenants/', MaxKeys: 1 });
    const second = (await engine.list({ store: 'contract-scans', prefix: 'private/contract-scans/', pathPrefix: 'tenants/', limit: 1, cursor: 'token-2' })).unwrap();
    expect(second).toEqual({ items: [], nextCursor: '' });
    expect(sent[1].input.ContinuationToken).toBe('token-2');
  });

  it('answers an engine error naming the store, the operation, the path and the S3 error', async () => {
    const { engine } = engineAnswering([() => { throw named('AccessDenied', 'Access Denied'); }]);
    const refused = (await engine.put({ ...LOCATION, body: new Uint8Array(1), contentType: 'application/pdf' })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesEngineError);
    expect(refused.message).toBe('File store "contract-scans": the put of "tenants/a.pdf" failed (AccessDenied): Access Denied.');
  });

  it('answers an engine error when HeadObject leaves out a member S3 always sends', async () => {
    const { engine } = engineAnswering([() => ({ ContentType: 'application/pdf' })]);
    expect((await engine.get(LOCATION)).unwrapErr()).toBeInstanceOf(WaldeFilesEngineError);
  });
});
