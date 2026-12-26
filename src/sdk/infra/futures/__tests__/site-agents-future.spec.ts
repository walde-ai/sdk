import { describe, expect, it, vi } from 'vitest';

import type { SiteAgent, SiteAgentsOffer } from '@/sdk/domain/entities/site-agent';
import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSiteAgentsRepository } from '@/sdk/infra/adapters/repositories/http-site-agents-repo';
import { BrowserSiteFuture } from '../browser-site-future';
import { SiteAgentsFuture } from '../site-agents-future';

const AGENTS: SiteAgent[] = [
  { profile: 'billing', name: 'Billing', description: '', handle: 'billing', requiredValues: ['customerId'] },
  { profile: 'support-chat', name: 'Support', description: 'Answers questions about orders.', handle: 'support', requiredValues: [] },
];

const OFFER: SiteAgentsOffer = { agents: AGENTS, hasInbox: true };

describe('admin.site({ id }).agents()', () => {
  it('lists the agents of the site', async () => {
    const agents = new SiteAgentsFuture({ read: async () => OFFER }, 'site-1');
    expect((await agents.list().resolve()).unwrap()).toEqual(AGENTS);
    expect((await agents.offer().resolve()).unwrap()).toEqual(OFFER);
  });

  it('resolves a server failure to an error with its sentence, and only navigates', async () => {
    const agents = new SiteAgentsFuture({ read: async () => { throw new Error('site/not-found: no site site-1'); } }, 'site-1');
    expect((await agents.list().resolve()).unwrapErr()).toMatchObject({ message: 'site/not-found: no site site-1' });
    expect((await agents.offer().resolve()).unwrapErr()).toMatchObject({ message: 'site/not-found: no site site-1' });
    await expect(agents.resolve()).rejects.toThrow(WaldeUsageError);
  });

  it('is on the browser client, which refuses it without its repository', async () => {
    const siteOf = (repository?: { read: () => Promise<SiteAgentsOffer> }): BrowserSiteFuture => new BrowserSiteFuture(
      {} as SiteRepository, 'site-1', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, repository,
    );
    expect((await siteOf({ read: async () => OFFER }).agents().list().resolve()).unwrap()).toEqual(AGENTS);
    expect(() => siteOf().agents()).toThrow(WaldeConfigurationError);
  });

  it('reads the route and keeps the members it knows', async () => {
    const get = vi.fn(async () => ({ agents: AGENTS.map((agent) => ({ ...agent, added: 'later' })), hasInbox: true }));
    expect(await new HttpSiteAgentsRepository({ get } as unknown as ApiClient).read('site 1')).toEqual(OFFER);
    expect(get).toHaveBeenCalledWith('/v1/sites/site%201/agents');
  });

  it('knows of no Inbox from an older platform', async () => {
    const get = async () => ({ agents: [] });
    expect(await new HttpSiteAgentsRepository({ get } as unknown as ApiClient).read('site-1')).toEqual({ agents: [], hasInbox: false });
  });
});
