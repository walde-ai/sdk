import { describe, it, expect, vi } from 'vitest';

import { Site, SiteState } from '@/sdk/domain/entities';
import { type SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { BrowserSiteFuture } from '@/sdk/infra/futures/browser-site-future';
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

describe('BrowserSiteFuture.setDefaultLocale', () => {
  it('resolves to the updated site the repository returns', async () => {
    const repo = makeRepo();
    const updated = new Site('site-1', 'Bonanno', SiteState.UPDATED, 'eu-central-1', none(), [], null, some('it-it'));
    repo.setDefaultLocale.mockResolvedValue(updated);

    const result = await new BrowserSiteFuture(repo, 'site-1').setDefaultLocale('it-it').resolve();

    expect(repo.setDefaultLocale).toHaveBeenCalledWith('site-1', 'it-it');
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.defaultLocale.isSome()).toBe(true);
    }
  });

  it('is a plain mutation: it never consults the mediator', async () => {
    const repo = makeRepo();
    repo.setDefaultLocale.mockResolvedValue(new Site('site-1', 'Bonanno', SiteState.UPDATED, 'eu-central-1'));
    const mediator = { consult: vi.fn() };

    await new BrowserSiteFuture(repo, 'site-1', mediator as never).setDefaultLocale('it-it').resolve();

    expect(mediator.consult).not.toHaveBeenCalled();
  });

  it("carries the server's rejection message", async () => {
    const repo = makeRepo();
    repo.setDefaultLocale.mockRejectedValue(new Error('Site must be in UPDATED state to set its primary language (current state: UPDATE_REQUESTED).'));

    const result = await new BrowserSiteFuture(repo, 'site-1').setDefaultLocale('it-it').resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toContain('current state: UPDATE_REQUESTED');
    }
  });
});
