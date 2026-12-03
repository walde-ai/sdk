import { describe, it, expect, vi } from 'vitest';

import { HttpSiteRepository } from '@/sdk/infra/adapters/repositories/http-site-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { Site, SiteState } from '@/sdk/domain/entities';
import { none, some } from '@/std';

function makeRepo(reply: unknown = {}) {
  // The ApiClient unwraps the standard envelope's `payload`.
  const get = vi.fn().mockResolvedValue({ payload: reply });
  const post = vi.fn().mockResolvedValue({ payload: reply });
  const httpClient = { get, post } as unknown as AdminHttpClient;
  return { repo: new HttpSiteRepository(new ApiClient(httpClient)), get, post };
}

const WIRE_SITE = {
  id: 'site-1',
  name: 'Bonanno',
  state: 'UPDATED',
  region: 'eu-central-1',
  url: 'https://abc.cloudfront.net',
  customDomains: [],
  createdAt: '2025-01-01T00:00:00.000Z',
};

describe('HttpSiteRepository — defaultLocale', () => {
  it('maps a declared wire code to some()', async () => {
    const { repo } = makeRepo({ ...WIRE_SITE, defaultLocale: 'it-it' });
    const site = await repo.get('site-1');
    expect(site.defaultLocale.isSome()).toBe(true);
    if (site.defaultLocale.isSome()) {
      expect(site.defaultLocale.value).toBe('it-it');
    }
  });

  it('maps a null and an absent wire field to none()', async () => {
    const nullRepo = makeRepo({ ...WIRE_SITE, defaultLocale: null });
    expect((await nullRepo.repo.get('site-1')).defaultLocale.isNone()).toBe(true);

    const absentRepo = makeRepo(WIRE_SITE);
    expect((await absentRepo.repo.get('site-1')).defaultLocale.isNone()).toBe(true);
  });

  it('reads a code outside the catalogue as not declared instead of failing the read', async () => {
    const { repo } = makeRepo({ ...WIRE_SITE, defaultLocale: 'xx-xx' });
    expect((await repo.get('site-1')).defaultLocale.isNone()).toBe(true);
  });

  it('maps the list and the associate-certificates site too', async () => {
    const { repo } = makeRepo({
      sites: [{ ...WIRE_SITE, defaultLocale: 'fr-fr' }, WIRE_SITE],
    });
    const sites = await repo.getAll();
    expect(sites[0]!.defaultLocale.isSome()).toBe(true);
    expect(sites[1]!.defaultLocale.isNone()).toBe(true);

    const assoc = makeRepo({ ...WIRE_SITE, defaultLocale: 'fr-fr', certificateAssociations: {} });
    const result = await assoc.repo.associateCertificates('site-1');
    expect(result.site.defaultLocale.isSome()).toBe(true);
  });

  it('sends defaultLocale on creation when the site declares one', async () => {
    const { repo, post } = makeRepo({ ...WIRE_SITE, defaultLocale: 'it-it' });

    await repo.save(new Site('', 'bonanno-prod', SiteState.UPDATE_REQUESTED, 'eu-central-1', none(), [], null, some('it-it')));

    expect(post).toHaveBeenCalledTimes(1);
    const [path, payload] = post.mock.calls[0]! as [string, Record<string, unknown>];
    expect(path).toBe('/v1/sites');
    expect(payload).toEqual({ state: 'UPDATE_REQUESTED', name: 'bonanno-prod', region: 'eu-central-1', defaultLocale: 'it-it' });
  });

  it('omits defaultLocale on creation when the site declares none', async () => {
    const { repo, post } = makeRepo(WIRE_SITE);

    await repo.save(new Site('', 'bonanno-prod', SiteState.UPDATE_REQUESTED, 'eu-central-1'));

    const payload = post.mock.calls[0]![1] as Record<string, unknown>;
    expect('defaultLocale' in payload).toBe(false);
  });

  it('never sends defaultLocale on an update, even when the entity carries one', async () => {
    const { repo, post } = makeRepo({ ...WIRE_SITE, defaultLocale: 'it-it' });

    await repo.save(new Site('site-1', 'Bonanno', SiteState.UPDATE_REQUESTED, 'eu-central-1', none(), [], null, some('fr-fr')));

    const [path, payload] = post.mock.calls[0]! as [string, Record<string, unknown>];
    expect(path).toBe('/v1/sites/site-1');
    expect('defaultLocale' in payload).toBe(false);
  });

  it('setDefaultLocale posts the locale to the dedicated endpoint and maps the returned site', async () => {
    const { repo, post } = makeRepo({ ...WIRE_SITE, defaultLocale: 'it-it' });

    const site = await repo.setDefaultLocale('site-1', 'it-it');

    expect(post).toHaveBeenCalledTimes(1);
    const [path, body] = post.mock.calls[0]! as [string, Record<string, unknown>, unknown];
    expect(path).toBe('/v1/sites/site-1/default-locale');
    expect(body).toEqual({ locale: 'it-it' });
    expect(site.defaultLocale.isSome()).toBe(true);
  });

  it("setDefaultLocale rejects with the HTTP client's mapped server message, untouched", async () => {
    const message = 'Site must be in UPDATED state to set its primary language (current state: UPDATE_REQUESTED).';
    const post = vi.fn().mockRejectedValue(new Error(message));
    const httpClient = { get: vi.fn(), post } as unknown as AdminHttpClient;
    const repo = new HttpSiteRepository(new ApiClient(httpClient));

    await expect(repo.setDefaultLocale('site-1', 'it-it')).rejects.toThrow(message);
  });
});
