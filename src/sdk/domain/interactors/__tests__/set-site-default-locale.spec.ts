import { describe, it, expect, vi } from 'vitest';

import { SetSiteDefaultLocale } from '@/sdk/domain/interactors/set-site-default-locale';
import { Site, SiteState } from '@/sdk/domain/entities';
import { type SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { none, some } from '@/std';

function makeRepo(): SiteRepository & { setDefaultLocale: ReturnType<typeof vi.fn> } {
  return {
    getAll: vi.fn(),
    get: vi.fn(),
    save: vi.fn(),
    addCustomDomain: vi.fn(),
    associateCertificates: vi.fn(),
    setDefaultLocale: vi.fn(),
  };
}

describe('SetSiteDefaultLocale', () => {
  it('resolves to the updated site the repository returns', async () => {
    const repo = makeRepo();
    const updated = new Site('site-1', 'Bonanno', SiteState.UPDATED, 'eu-central-1', none(), [], null, some('it-it'));
    repo.setDefaultLocale.mockResolvedValue(updated);

    const result = await new SetSiteDefaultLocale(repo).execute('site-1', 'it-it');

    expect(repo.setDefaultLocale).toHaveBeenCalledWith('site-1', 'it-it');
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toBe(updated);
      expect(result.value.defaultLocale.isSome()).toBe(true);
    }
  });

  it("carries the server's message on a rejection", async () => {
    const repo = makeRepo();
    repo.setDefaultLocale.mockRejectedValue(new Error('Site must be in UPDATED state to set its primary language (current state: UPDATE_REQUESTED).'));

    const result = await new SetSiteDefaultLocale(repo).execute('site-1', 'it-it');

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toContain('current state: UPDATE_REQUESTED');
    }
  });

  it('normalizes a non-Error rejection', async () => {
    const repo = makeRepo();
    repo.setDefaultLocale.mockRejectedValue('boom');

    const result = await new SetSiteDefaultLocale(repo).execute('site-1', 'it-it');
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe('Unknown error');
    }
  });
});
