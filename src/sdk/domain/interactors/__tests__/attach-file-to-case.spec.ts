import { describe, expect, it } from 'vitest';

import { err, ok } from '@/std';
import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type { OneCaseOperations } from '@/sdk/domain/entities/case/case-operations';
import type { StartedCaseUpload, WaldeCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import { WaldeCaseError, WaldeFilesError, WaldeLocalError, WaldeUsageError } from '@/sdk/domain/errors';
import { AttachFileToCase } from '../attach-file-to-case';
import type { AttachFileToCaseDependencies } from '../attach-file-to-case';

const ADDRESS: CaseAddress = { siteId: 'site-1', case: '1042' };
const FILE: WaldeCaseFile = {
  id: 'file-1',
  name: 'invoice.pdf',
  contentType: 'application/pdf',
  sizeBytes: 5,
  attachedAt: '2026-12-24T10:00:00.000Z',
  author: { kind: 'user', user: { scope: 'walde', userId: 'u-1' }, name: 'Anna' },
};
const TARGET = { method: 'POST', url: 'https://storage/upload', fields: { key: 'k' }, expiresAt: '2026-12-24T10:10:00.000Z' } as const;
const STARTED: StartedCaseUpload = { kind: 'upload', fileId: 'file-1', target: TARGET };

interface Setup {
  readonly attach: AttachFileToCase;
  /** Every call on the platform and on the storage, in order. */
  readonly calls: unknown[];
}

function setup(answers: Partial<Record<keyof OneCaseOperations, unknown>>, replaced: Partial<AttachFileToCaseDependencies> = {}): Setup {
  const calls: unknown[] = [];
  const attach = new AttachFileToCase({
    cases: {
      onCase: async (address, op, members) => {
        calls.push([op, address, members]);
        const answer = answers[op];
        if (answer instanceof Error) {
          throw answer;
        }
        return answer as OneCaseOperations[typeof op]['answer'];
      },
    },
    disk: {
      sizeOf: async (path) => { calls.push(['sizeOf', path]); return 5; },
      upload: async (target, path, contentType) => { calls.push(['disk', target, path, contentType]); },
    },
    blobs: { upload: async (target, blob) => { calls.push(['blob', target, blob]); return ok(undefined); } },
    contentTypeOf: (name) => `type-of/${name}`,
    ...replaced,
  });
  return { attach, calls };
}

describe('AttachFileToCase', () => {
  it('uploads a file of the disk under its own name and attaches it', async () => {
    const { attach, calls } = setup({ 'start-upload': STARTED, 'attach-file': FILE });

    await expect(attach.execute({ address: ADDRESS, source: { path: './in/invoice.pdf' } })).resolves.toEqual(FILE);

    expect(calls).toEqual([
      ['sizeOf', './in/invoice.pdf'],
      ['start-upload', ADDRESS, { name: 'invoice.pdf', contentType: 'type-of/invoice.pdf', sizeBytes: 5 }],
      ['disk', { ...TARGET, path: 'invoice.pdf' }, './in/invoice.pdf', 'type-of/invoice.pdf'],
      ['attach-file', ADDRESS, { fileId: 'file-1', name: 'invoice.pdf' }],
    ]);
  });

  it('uploads a file of the disk with the type that is given', async () => {
    const { attach, calls } = setup({ 'start-upload': STARTED, 'attach-file': FILE });

    await attach.execute({ address: ADDRESS, source: { path: './in/offer.docx', contentType: 'application/msword' } });

    expect(calls).toContainEqual(['start-upload', ADDRESS, { name: 'offer.docx', contentType: 'application/msword', sizeBytes: 5 }]);
    expect(calls).toContainEqual(['disk', { ...TARGET, path: 'offer.docx' }, './in/offer.docx', 'application/msword']);
  });

  it('attaches nothing once its signal is aborted, also after the last byte has gone', async () => {
    const stop = new AbortController();
    const signals: unknown[] = [];
    const { attach, calls } = setup({ 'start-upload': STARTED, 'attach-file': FILE }, {
      blobs: { upload: async (_target, _blob, signal) => { signals.push(signal); stop.abort(); return ok(undefined); } },
    });

    await expect(attach.execute({ address: ADDRESS, source: { blob: new Blob(['hello']), name: 'invoice.pdf', signal: stop.signal } })).rejects.toThrow('aborted');

    expect(signals).toEqual([stop.signal]);
    expect(calls.map((call) => (call as unknown[])[0])).toEqual(['start-upload']);
  });

  it('uploads a blob with the type it has, or else with the one of its name', async () => {
    const typed = new Blob(['hello'], { type: 'application/pdf' });
    const untyped = new Blob(['hello']);
    const { attach, calls } = setup({ 'start-upload': STARTED, 'attach-file': FILE });

    await attach.execute({ address: ADDRESS, source: { blob: typed, name: 'invoice.pdf' } });
    await attach.execute({ address: ADDRESS, source: { blob: untyped, name: 'invoice.pdf' } });

    expect(calls).toEqual([
      ['start-upload', ADDRESS, { name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 5 }],
      ['blob', { ...TARGET, path: 'invoice.pdf' }, typed],
      ['attach-file', ADDRESS, { fileId: 'file-1', name: 'invoice.pdf' }],
      ['start-upload', ADDRESS, { name: 'invoice.pdf', contentType: 'type-of/invoice.pdf', sizeBytes: 5 }],
      ['blob', { ...TARGET, path: 'invoice.pdf' }, untyped],
      ['attach-file', ADDRESS, { fileId: 'file-1', name: 'invoice.pdf' }],
    ]);
  });

  it('uploads nothing when the case has the file already', async () => {
    const { attach, calls } = setup({ 'start-upload': { kind: 'attached', file: FILE } });

    await expect(attach.execute({ address: ADDRESS, source: { blob: new Blob(['hello']), name: 'invoice.pdf' } })).resolves.toEqual(FILE);

    expect(calls).toHaveLength(1);
  });

  it('uploads nothing when the platform refuses the file', async () => {
    const refusal = new WaldeCaseError('too-many-files', 'A case has at most 100 files.');
    const { attach, calls } = setup({ 'start-upload': refusal });

    await expect(attach.execute({ address: ADDRESS, source: { path: 'invoice.pdf' } })).rejects.toBe(refusal);

    expect(calls).toHaveLength(2);
  });

  it('does not attach a file that the storage refused, from the disk or as a blob', async () => {
    const refusal = new WaldeFilesError('upload-refused', 'refused');
    const { attach, calls } = setup({ 'start-upload': STARTED, 'attach-file': FILE }, {
      disk: { sizeOf: async () => 5, upload: async () => { throw refusal; } },
      blobs: { upload: async () => err(refusal) },
    });

    await expect(attach.execute({ address: ADDRESS, source: { path: 'invoice.pdf' } })).rejects.toBe(refusal);
    await expect(attach.execute({ address: ADDRESS, source: { blob: new Blob(['hello']), name: 'invoice.pdf' } })).rejects.toBe(refusal);

    expect(calls.map((call) => (call as unknown[])[0])).toEqual(['start-upload', 'start-upload']);
  });

  it('asks the platform nothing about a file that cannot be read', async () => {
    const { attach, calls } = setup({}, {
      disk: { sizeOf: async () => { throw new Error('ENOENT: no such file or directory'); }, upload: async () => undefined },
    });

    const failure = attach.execute({ address: ADDRESS, source: { path: './missing.pdf' } });

    await expect(failure).rejects.toThrow(WaldeLocalError);
    await expect(failure).rejects.toThrow('The file "./missing.pdf" cannot be read: ENOENT: no such file or directory');
    expect(calls).toEqual([]);
  });

  it('refuses a path on a client without a disk', async () => {
    const { attach, calls } = setup({}, { disk: null });

    await expect(attach.execute({ address: ADDRESS, source: { path: './invoice.pdf' } })).rejects.toThrow(WaldeUsageError);
    expect(calls).toEqual([]);
  });
});
