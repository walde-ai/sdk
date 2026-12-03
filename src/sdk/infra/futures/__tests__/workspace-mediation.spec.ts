import { describe, it, expect, vi } from 'vitest';
import { ProjectsListFuture } from '../projects-future';
import { BriefsFuture } from '../briefs-future';
import { BriefFuture } from '../brief-future';
import { EstimatesFuture } from '../estimates-future';
import { EstimateFuture } from '../estimate-future';
import { FormatsListFuture } from '../formats-future';
import { SiteContentsListFuture } from '../site-contents-future';
import { BrowserSiteFuture } from '../browser-site-future';
import { hydrateCommand, UnknownCommandOperationError } from '../hydrate-command';
import type { MediationGraph } from '../hydrate-command';
import { toSiteDto, fromSiteDto } from '@/sdk/domain/entities/site-dto';
import { Site, SiteState } from '@/sdk/domain/entities/site';
import { Project } from '@/sdk/domain/entities/project';
import { Brief, BriefEnvelope } from '@/sdk/domain/entities/brief';
import { Estimate, EstimateEnvelope } from '@/sdk/domain/entities/estimate';
import type { EstimateRepository } from '@/sdk/domain/ports/out/estimate-repository';
import { FormatDefinition } from '@/sdk/domain/entities/format-definition';
import { Content } from '@/sdk/domain/entities/content';
import { some, none } from '@/std';
import type { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import type { ProjectRepository } from '@/sdk/domain/ports/out/project-repository';
import type { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';
import type { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import type { ContentRepo } from '@/sdk/domain/ports/out/content-repo';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

const projects = [
  new Project('project-1', 'One', [{ name: 'prod', siteId: 'site-1' }], 'ACTIVE', '', '2026-01-01', '2026-01-01'),
];

const envelopes: BriefEnvelope[] = [
  {
    id: 'brief-1',
    projectId: 'project-1',
    tenantId: 'tenant-1',
    title: 'A brief',
    state: 'DRAFT',
    createdAt: '2026-10-01T00:00:00.000Z',
    tags: {},
  },
];

const brief = new Brief(
  'brief-1',
  'project-1',
  'tenant-1',
  'A brief',
  'DRAFT',
  '2026-10-01T00:00:00.000Z',
  { intent: 'Do it' },
  [],
  [],
  [],
  {},
);

const estimateEnvelopes: EstimateEnvelope[] = [
  {
    id: 'estimate-1',
    tenantId: 'tenant-1',
    projectId: '',
    title: 'An unlinked estimate',
    state: 'DRAFT',
    createdAt: '2026-10-24T00:00:00.000Z',
  },
];

const estimate = new Estimate(
  'estimate-1',
  'tenant-1',
  '',
  'An unlinked estimate',
  'DRAFT',
  'en',
  'EUR',
  '2026-10-24T00:00:00.000Z',
  '',
  [],
  [],
  [],
  [],
  [],
);

const formats: FormatDefinition[] = [
  { id: 'format-1', projectId: 'project-1', name: 'Release notes', fields: [] } as unknown as FormatDefinition,
];

const contents = [new Content('content-1', 'site-1', 'A post', 'posts/a-post', 'PUBLISHED', 'native:post:v01')];

const siteWithUrl = new Site('site-1', 'Prod', SiteState.UPDATED, 'eu-west-1', some('https://example.com'), [], '2026-01-01');
const siteWithoutUrl = new Site('site-2', 'Dev', SiteState.UPDATED, 'eu-west-1', none(), [], '2026-01-01');

function makeRepos() {
  return {
    projectsRepo: {
      getAll: vi.fn(async () => projects),
    } as unknown as ProjectRepository,
    briefRepo: {
      list: vi.fn(async () => envelopes),
      getById: vi.fn(async () => brief),
      appendEvent: vi.fn(async () => brief),
    } as unknown as BriefRepository,
    estimateRepo: {
      list: vi.fn(async () => estimateEnvelopes),
      getById: vi.fn(async () => estimate),
      getEvents: vi.fn(async () => []),
      appendEvent: vi.fn(async () => estimate),
    } as unknown as EstimateRepository,
    formatsRepo: {
      list: vi.fn(async () => formats),
    } as unknown as FormatRepository,
    contentRepo: {
      list: vi.fn(async () => contents),
    } as unknown as ContentRepo,
    sitesRepo: {
      get: vi.fn(async (siteId: string) => (siteId === 'site-2' ? siteWithoutUrl : siteWithUrl)),
      addCustomDomain: vi.fn(async () => siteWithUrl),
      associateCertificates: vi.fn(async () => ({
        site: siteWithUrl,
        certificateAssociations: {},
      })),
    } as unknown as SiteRepository,
  };
}

function makeGraph(repos: ReturnType<typeof makeRepos>): MediationGraph {
  return {
    chatSessionRepo: undefined as never,
    ...repos,
  };
}

describe('workspace mediable futures round trip', () => {
  it('projects.list: dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repos = makeRepos();
    const direct = await new ProjectsListFuture({ parent: undefined as never, projectsRepo: repos.projectsRepo }).resolve();

    const descriptor = new ProjectsListFuture({ parent: undefined as never, projectsRepo: repos.projectsRepo }).dehydrate();
    expect(descriptor).toEqual({ op: 'projects.list', params: {} });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
    expect(repos.projectsRepo.getAll).toHaveBeenCalledTimes(2);
  });

  it('briefs.list (scoped): dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repos = makeRepos();
    const direct = await new BriefsFuture({ parent: undefined as never, briefRepo: repos.briefRepo, projectId: 'project-1' }).resolve();

    const descriptor = new BriefsFuture({ parent: undefined as never, briefRepo: repos.briefRepo, projectId: 'project-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'briefs.list', params: { projectId: 'project-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
    expect(repos.briefRepo.list).toHaveBeenCalledWith('project-1');
  });

  it('briefs.list (unfiltered): dehydrates an empty-string projectId and the round trip preserves the semantics', async () => {
    const repos = makeRepos();
    const unfiltered = new BriefsFuture({ parent: undefined as never, briefRepo: repos.briefRepo });
    expect(unfiltered.dehydrate()).toEqual({ op: 'briefs.list', params: { projectId: '' } });

    const direct = await unfiltered.resolve();
    const hydrated = await hydrateCommand(unfiltered.dehydrate(), makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
    // The empty string is falsy on the repository: both paths list unfiltered.
    expect(repos.briefRepo.list).toHaveBeenNthCalledWith(1, undefined);
    expect(repos.briefRepo.list).toHaveBeenNthCalledWith(2, '');
  });

  it('briefs.get: dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repos = makeRepos();
    const direct = await new BriefFuture({ parent: undefined as never, briefRepo: repos.briefRepo, briefId: 'brief-1' }).resolve();

    const descriptor = new BriefFuture({ parent: undefined as never, briefRepo: repos.briefRepo, briefId: 'brief-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'briefs.get', params: { briefId: 'brief-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
  });

  it('estimates.list (scoped): dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repos = makeRepos();
    const direct = await new EstimatesFuture({ parent: undefined as never, estimateRepo: repos.estimateRepo, projectId: 'project-1' }).resolve();

    const descriptor = new EstimatesFuture({ parent: undefined as never, estimateRepo: repos.estimateRepo, projectId: 'project-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'estimates.list', params: { projectId: 'project-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
    expect(repos.estimateRepo.list).toHaveBeenCalledWith('project-1');
  });

  it('estimates.list (unfiltered) dehydrates the empty-string projectId', async () => {
    const repos = makeRepos();
    const unfiltered = new EstimatesFuture({ parent: undefined as never, estimateRepo: repos.estimateRepo });
    expect(unfiltered.dehydrate()).toEqual({ op: 'estimates.list', params: { projectId: '' } });

    await unfiltered.resolve();
    expect(repos.estimateRepo.list).toHaveBeenCalledWith(undefined);
  });

  it('estimates.get: dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repos = makeRepos();
    const direct = await new EstimateFuture({ parent: undefined as never, estimateRepo: repos.estimateRepo, estimateId: 'estimate-1' }).resolve();

    const descriptor = new EstimateFuture({ parent: undefined as never, estimateRepo: repos.estimateRepo, estimateId: 'estimate-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'estimates.get', params: { estimateId: 'estimate-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
  });

  it('estimate mutations never consult the mediator', async () => {
    const repos = makeRepos();
    const mediator: FutureMediator = { mediate: vi.fn(async () => null) };
    const future = new EstimateFuture({ parent: undefined as never, estimateRepo: repos.estimateRepo, estimateId: 'estimate-1', mediator });

    await future.setContent({ executiveSummary: 'Context. Objectives.' }).resolve();
    await future.addComment({ content: 'A comment' }).resolve();
    await future.markReady().resolve();
    await future.reopenDraft().resolve();
    await future.archive().resolve();
    await future.create({ projectId: '', title: 'T', language: 'en', currency: 'EUR' }).resolve();

    expect(mediator.mediate).not.toHaveBeenCalled();
    expect(repos.estimateRepo.appendEvent).toHaveBeenCalledTimes(6);
  });

  it('formats.list: dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repos = makeRepos();
    const direct = await new FormatsListFuture({ parent: undefined as never, formatsRepo: repos.formatsRepo, projectId: 'project-1' }).resolve();

    const descriptor = new FormatsListFuture({ parent: undefined as never, formatsRepo: repos.formatsRepo, projectId: 'project-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'formats.list', params: { projectId: 'project-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
  });

  it('content.list: dehydrate, hydrate, resolve equals direct resolve over the repository rows', async () => {
    const repos = makeRepos();
    const direct = await new SiteContentsListFuture({ parent: undefined as never, contentRepo: repos.contentRepo, siteId: 'site-1' }).resolve();

    expect(direct.isOk() && direct.value).toEqual([
      { id: 'content-1', siteId: 'site-1', name: 'A post', key: 'posts/a-post', state: 'PUBLISHED', formatId: 'native:post:v01' },
    ]);

    const descriptor = new SiteContentsListFuture({ parent: undefined as never, contentRepo: repos.contentRepo, siteId: 'site-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'content.list', params: { siteId: 'site-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();

    expect(hydrated).toEqual(direct);
  });

  it('sites.get: hydrate encodes the SiteDto; the mediable future decodes it back into a real Site', async () => {
    const repos = makeRepos();
    const descriptor = new BrowserSiteFuture(repos.sitesRepo, 'site-1').get().dehydrate();
    expect(descriptor).toEqual({ op: 'sites.get', params: { siteId: 'site-1' } });

    const hydrated = await hydrateCommand(descriptor, makeGraph(repos)).resolve();
    expect(hydrated.isOk()).toBe(true);
    const wireValue = (hydrated as { ok: true; value: unknown }).value;
    expect(wireValue).toEqual(toSiteDto(siteWithUrl));
    expect(wireValue).not.toBe(siteWithUrl);

    // The page side: a mediated reply carrying the DTO decodes into a real
    // Site with a real Option url.
    const mediated = { ok: true, value: structuredClone(wireValue) } as never;
    const decoded = await new BrowserSiteFuture(
      repos.sitesRepo,
      'site-1',
      { mediate: vi.fn(async () => mediated) } as unknown as FutureMediator,
    )
      .get()
      .resolve();
    expect(decoded.isOk()).toBe(true);
    expect(decoded.isOk() && decoded.value.url.isSome()).toBe(true);
    expect(decoded.isOk() && decoded.value.url.isSome() && decoded.value.url.value).toBe('https://example.com');
    expect(repos.sitesRepo.get).toHaveBeenCalledTimes(1); // only the hydrated side fetched
  });

  it('hydration of every new op consults only its own repository', async () => {
    const repos = makeRepos();
    const graph = makeGraph(repos);
    await hydrateCommand({ op: 'projects.list', params: {} }, graph).resolve();
    expect(repos.projectsRepo.getAll).toHaveBeenCalledTimes(1);
    await hydrateCommand({ op: 'briefs.list', params: { projectId: 'project-1' } }, graph).resolve();
    expect(repos.briefRepo.list).toHaveBeenCalledTimes(1);
    await hydrateCommand({ op: 'briefs.get', params: { briefId: 'brief-1' } }, graph).resolve();
    expect(repos.briefRepo.getById).toHaveBeenCalledTimes(1);
    await hydrateCommand({ op: 'formats.list', params: { projectId: 'project-1' } }, graph).resolve();
    expect(repos.formatsRepo.list).toHaveBeenCalledTimes(1);
    await hydrateCommand({ op: 'content.list', params: { siteId: 'site-1' } }, graph).resolve();
    expect(repos.contentRepo.list).toHaveBeenCalledTimes(1);
    await hydrateCommand({ op: 'sites.get', params: { siteId: 'site-1' } }, graph).resolve();
    expect(repos.sitesRepo.get).toHaveBeenCalledTimes(1);
  });

  it('hydrateCommand throws for the new ops on malformed descriptors', () => {
    const graph = makeGraph(makeRepos());
    expect(() => hydrateCommand({ op: 'briefs.get', params: {} }, graph)).toThrow();
    expect(() => hydrateCommand({ op: 'formats.list', params: {} }, graph)).toThrow();
    expect(() => hydrateCommand({ op: 'content.list', params: {} }, graph)).toThrow();
    expect(() => hydrateCommand({ op: 'sites.get', params: {} }, graph)).toThrow();
  });

  it('hydrateCommand throws UnknownCommandOperationError for an unknown op', () => {
    expect(() => hydrateCommand({ op: 'does.not_exist', params: {} }, makeGraph(makeRepos()))).toThrow(
      UnknownCommandOperationError,
    );
  });
});

describe('the site DTO codec', () => {
  it('round trips a Some url through toSiteDto/fromSiteDto', () => {
    const dto = toSiteDto(siteWithUrl);
    expect(dto.url).toEqual({ kind: 'some', value: 'https://example.com' });
    const decoded = fromSiteDto(dto);
    expect(decoded.url.isSome()).toBe(true);
    expect(decoded.url.isSome() && decoded.url.value).toBe('https://example.com');
    expect(decoded).toEqual(siteWithUrl);
  });

  it('round trips a None url through toSiteDto/fromSiteDto', () => {
    const dto = toSiteDto(siteWithoutUrl);
    expect(dto.url).toEqual({ kind: 'none' });
    const decoded = fromSiteDto(dto);
    expect(decoded.url.isNone()).toBe(true);
    expect(decoded).toEqual(siteWithoutUrl);
  });

  it('structured-clones losslessly through the DTO', () => {
    const cloned: unknown = structuredClone(toSiteDto(siteWithUrl));
    const decoded = fromSiteDto(cloned as ReturnType<typeof toSiteDto>);
    expect(decoded).toEqual(siteWithUrl);
    expect(decoded.url.isSome()).toBe(true);
  });
});

describe('site mediation binds to the get operation alone', () => {
  it('only get consults the mediator; ready and the mutations execute locally', async () => {
    const repos = makeRepos();
    const mediate = vi.fn(async () => ({ ok: true, value: toSiteDto(siteWithUrl) }));
    const mediator = { mediate } as unknown as FutureMediator;

    await new BrowserSiteFuture(repos.sitesRepo, 'site-1', mediator).get().resolve();
    expect(mediate).toHaveBeenCalledTimes(1);
    // The mediated get never touched the repository.
    expect(repos.sitesRepo.get).not.toHaveBeenCalled();

    mediate.mockClear();
    await new BrowserSiteFuture(repos.sitesRepo, 'site-1', mediator)
      .addCustomDomain('www.example.com')
      .resolve();
    expect(mediate).not.toHaveBeenCalled();
    expect(repos.sitesRepo.addCustomDomain).toHaveBeenCalledTimes(1);
    expect(repos.sitesRepo.get).not.toHaveBeenCalled();

    mediate.mockClear();
    await new BrowserSiteFuture(repos.sitesRepo, 'site-2', mediator)
      .ready({ timeoutMs: 1 })
      .resolve();
    expect(mediate).not.toHaveBeenCalled();
    // ready polls through the repository's get, never through the mediator.
    expect(repos.sitesRepo.get).toHaveBeenCalled();
  });
});

describe('mediator consultation on resolve (workspace futures)', () => {
  it('consults the mediator and honors a returned serialized result without touching the repo', async () => {
    const repos = makeRepos();
    const mediate = vi.fn(async () => ({ ok: true, value: envelopes }));
    const future = new BriefsFuture({ parent: undefined as never, briefRepo: repos.briefRepo, mediator: { mediate } as FutureMediator, projectId: 'project-1' });

    const result = await future.resolve();

    expect(mediate).toHaveBeenCalledWith({ op: 'briefs.list', params: { projectId: 'project-1' } });
    expect(result.isOk() && result.value).toEqual(envelopes);
    expect(repos.briefRepo.list).not.toHaveBeenCalled();
  });

  it('brief mutations (appendEvent) never consult the mediator', async () => {
    const repos = makeRepos();
    const mediate = vi.fn(async () => ({ ok: true, value: brief }));
    const future = new BriefFuture({ parent: undefined as never, briefRepo: repos.briefRepo, briefId: 'brief-1', mediator: { mediate } as FutureMediator });

    await future
      .appendEvent({ type: 'edit', payload: { state: 'INTENT_DEFINED' } })
      .resolve();

    expect(mediate).not.toHaveBeenCalled();
    expect(repos.briefRepo.appendEvent).toHaveBeenCalledTimes(1);
  });

  it('falls back to local execution when the mediator declines with null', async () => {
    const repos = makeRepos();
    const mediate = vi.fn(async () => null);
    const future = new ProjectsListFuture({ parent: undefined as never, projectsRepo: repos.projectsRepo, mediator: { mediate } as FutureMediator });

    const result = await future.resolve();

    expect(result.isOk() && result.value).toEqual(projects);
    expect(repos.projectsRepo.getAll).toHaveBeenCalledTimes(1);
  });

  it('falls back to local execution when the mediator throws', async () => {
    const repos = makeRepos();
    const mediate = vi.fn(async () => {
      throw new Error('worker gone');
    });
    const future = new FormatsListFuture({ parent: undefined as never, formatsRepo: repos.formatsRepo, projectId: 'project-1', mediator: { mediate } as FutureMediator });

    const result = await future.resolve();

    expect(result.isOk() && result.value).toEqual(formats);
    expect(repos.formatsRepo.list).toHaveBeenCalledTimes(1);
  });

  it('falls back to local execution when no mediator is configured', async () => {
    const repos = makeRepos();
    const future = new SiteContentsListFuture({ parent: undefined as never, contentRepo: repos.contentRepo, siteId: 'site-1' });

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(repos.contentRepo.list).toHaveBeenCalledTimes(1);
  });
});
