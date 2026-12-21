import { describe, expect, it } from 'vitest';

import { none } from '@/std';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { SiteFileStore } from '@/sdk/domain/entities/site-file-store';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';
import { SiteFilesFuture } from '../site-files-future';

const STORES: SiteFileStore[] = [
  { name: 'avatars', access: 'public', accept: ['image/png'], maxSizeBytes: 2097152, terminationProtection: true },
];

function repository(overrides: Partial<SiteFilesRepository> = {}): SiteFilesRepository {
  return {
    list: async () => STORES,
    listFiles: async () => ({ items: [], nextCursor: '' }),
    get: async () => none(),
    delete: async () => undefined,
    uploadTarget: async () => { throw new Error('unused'); },
    downloadTarget: async () => { throw new Error('unused'); },
    ...overrides,
  };
}

describe('admin.site({ id }).files()', () => {
  it('lists the stores of the site', async () => {
    const files = new SiteFilesFuture({ repository: repository(), transfer: null, siteId: 'site-1' });
    expect((await files.list().resolve()).unwrap()).toEqual(STORES);
  });

  it('resolves a server failure to its metadata.error', async () => {
    const files = new SiteFilesFuture({
      repository: repository({ list: async () => { throw new Error('site/not-found: no site site-1'); } }),
      transfer: null,
      siteId: 'site-1',
    });
    expect((await files.list().resolve()).unwrapErr()).toBe('site/not-found: no site site-1');
  });

  it('only navigates, and checks the store name when store({ name }) is built', async () => {
    const files = new SiteFilesFuture({ repository: repository(), transfer: null, siteId: 'site-1' });
    await expect(files.resolve()).rejects.toThrow(WaldeUsageError);
    expect(() => files.store({ name: 'Avatars' })).toThrow(WaldeValidationError);
    expect(() => files.store({ name: '-avatars' })).toThrow(WaldeValidationError);
    await expect(files.store({ name: 'avatars' }).resolve()).rejects.toThrow(WaldeUsageError);
  });
});
