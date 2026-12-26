import { describe, expect, it } from 'vitest';

import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type { OneCaseOperations } from '@/sdk/domain/entities/case/case-operations';
import type { OpenedCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import { WaldeCaseError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { DownloadCaseFile } from '../download-case-file';
import type { DownloadCaseFileDependencies } from '../download-case-file';

const ADDRESS: CaseAddress = { siteId: 'site-1', case: '1042' };
const OPENED: OpenedCaseFile = {
  file: {
    id: 'file-1',
    name: '.npmrc',
    contentType: 'text/plain',
    sizeBytes: 5,
    attachedAt: '2026-12-24T10:00:00.000Z',
    author: { kind: 'user', user: { scope: 'walde', userId: 'u-1' }, name: 'Anna' },
  },
  target: { url: 'https://storage/file-1', expiresAt: '2026-12-24T10:05:00.000Z' },
};

function setup(replaced: Partial<DownloadCaseFileDependencies>): { readonly download: DownloadCaseFile; readonly calls: unknown[] } {
  const calls: unknown[] = [];
  const download = new DownloadCaseFile({
    cases: {
      onCase: async (address, op, members) => {
        calls.push([op, address, members]);
        return OPENED as OneCaseOperations[typeof op]['answer'];
      },
    },
    disk: { downloadNew: async (url, destPath) => { calls.push(['disk', url, destPath]); } },
    ...replaced,
  });
  return { download, calls };
}

describe('DownloadCaseFile', () => {
  it('saves the file at the path of the caller, whatever its own name is', async () => {
    const { download, calls } = setup({});

    await expect(download.execute({ address: ADDRESS, fileId: 'file-1', destPath: './rechnung.pdf' })).resolves.toEqual({
      file: OPENED.file,
      destPath: './rechnung.pdf',
    });

    expect(calls).toEqual([
      ['open-file', ADDRESS, { fileId: 'file-1' }],
      ['disk', 'https://storage/file-1', './rechnung.pdf'],
    ]);
  });

  it('writes nothing when the platform refuses the file', async () => {
    const refusal = new WaldeCaseError('file-not-found', 'This case has no such file.');
    const { download, calls } = setup({ cases: { onCase: async () => { throw refusal; } } });

    await expect(download.execute({ address: ADDRESS, fileId: 'file-1', destPath: './a.pdf' })).rejects.toBe(refusal);

    expect(calls).toEqual([]);
  });

  it('passes on what the disk refuses', async () => {
    const refusal = new WaldeValidationError('./a.pdf already exists.');
    const { download } = setup({ disk: { downloadNew: async () => { throw refusal; } } });

    await expect(download.execute({ address: ADDRESS, fileId: 'file-1', destPath: './a.pdf' })).rejects.toBe(refusal);
  });

  it('asks for nothing on a client without a disk', async () => {
    const { download, calls } = setup({ disk: null });

    await expect(download.execute({ address: ADDRESS, fileId: 'file-1', destPath: './a.pdf' })).rejects.toThrow(WaldeUsageError);

    expect(calls).toEqual([]);
  });
});
