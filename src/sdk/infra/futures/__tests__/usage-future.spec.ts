import { describe, it, expect, vi } from 'vitest';

import { UsageBreakdownFuture, UsageFuture } from '@/sdk/infra/futures/usage-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { MakeWaldeAdmin } from '@/sdk/make-walde-admin-browser';
import { MockCredentialsProvider } from '@/sdk/dev/mock-credentials-provider';
import type { FetchImplementation } from '@/sdk/infra/adapters/http-request-handler';
import type { UsageRepository } from '@/sdk/domain/ports/out/usage-repository';
import type { UsageBreakdown, UsageBreakdownInput, UsageSummary } from '@/sdk/domain/entities/usage';

/**
 * The usage subject (spec issues/2026-11-14-plan-included-usage): the
 * subject future is pure navigation, the two reads ride the repository
 * one-to-one with no client-side validation, failures surface as
 * `Result.err` strings — never mediated, never throwing — and both admin
 * roots (and the browser entry the hub consumes) register the subject.
 */

const ADMIN = {} as WaldeAdmin;

const RANGE_FUTURE_MESSAGE = 'usage/range-future: toDt must not be later than today (UTC)';

const SUMMARY: UsageSummary = {
  periodStart: Date.UTC(2026, 10, 1),
  periodEnd: Date.UTC(2026, 11, 1),
  includedMicroCredits: 200000000,
  includedExpiresAt: Date.UTC(2026, 11, 1),
  purchasedMicroCredits: 80000000,
  purchasedExpiresAt: 0,
  usedMicroCredits: 142340000,
  allowances: { storageGb: 20, egressGb: 100, projects: 5, apiRequests: 10000, apiComputeGbHours: 2 },
  allowanceItems: [
    {
      category: 'compute',
      selector: '*',
      unit: 'minutes',
      label: 'Agent minutes',
      allowance: 300,
      consumed: 124,
      overageMicroCredits: 0,
      displayUnit: 'min',
      displayFactor: 1,
      basis: 'total',
    },
  ],
  activeProjects: 2,
  planName: 'Pro',
};

const BREAKDOWN: UsageBreakdown = {
  fromDt: '2026-11-01',
  toDt: '2026-11-21',
  agents: [
    { agentSlug: 'coder', microCredits: 100000000, overageMicroCredits: 30400000 },
    { agentSlug: 'product-manager', microCredits: 37480000, overageMicroCredits: 37480000 },
  ],
  projects: [
    {
      projectId: 'proj-1',
      projectName: 'Acme Site',
      items: [
        {
          category: 'egress',
          quantities: { bytes: 120000000000 },
          allowance: { bytes: 100000000000 },
          includedQuantities: { bytes: 100000000000 },
          overageQuantities: { bytes: 20000000000 },
          overageMicroCredits: 4860000,
        },
      ],
      overageMicroCredits: 4860000,
    },
  ],
  workflows: [{ projectId: 'proj-1', projectName: 'Acme Site', workflow: 'refund-request', microCredits: 2410000 }],
  totalMicroCredits: 142340000,
};

const RANGE: UsageBreakdownInput = { fromDt: '2026-11-01', toDt: '2026-11-21' };

function makeRepo(): UsageRepository & {
  getSummary: ReturnType<typeof vi.fn>;
  getBreakdown: ReturnType<typeof vi.fn>;
  listRuns: ReturnType<typeof vi.fn>;
  getRun: ReturnType<typeof vi.fn>;
} {
  return {
    getSummary: vi.fn().mockResolvedValue(SUMMARY),
    getBreakdown: vi.fn().mockResolvedValue(BREAKDOWN),
    listRuns: vi.fn(),
    getRun: vi.fn(),
  };
}

function envelopeResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The public browser entry with every network call captured by `fetchImpl`. */
function makeBrowserAdmin(fetchImpl: FetchImplementation): WaldeAdminBrowser {
  return MakeWaldeAdmin({
    credentialsProvider: new MockCredentialsProvider(),
    endpoint: 'https://api.walde.ai',
    wsEndpoint: 'wss://ws.walde.ai',
    clientId: 'client-id',
    region: 'eu-central-1',
    userPoolId: 'eu-central-1_pool',
    fetchImpl,
  });
}

describe('UsageFuture', () => {
  it('is pure navigation: it refuses direct resolution and touches no repository', async () => {
    const repo = makeRepo();
    const future = new UsageFuture({ parent: ADMIN, usageRepo: repo });

    await expect(future.resolve()).rejects.toThrow(/not directly resolvable — call summary, breakdown, runs or run/);
    expect(repo.getSummary).not.toHaveBeenCalled();
    expect(repo.getBreakdown).not.toHaveBeenCalled();
  });

  it('summary() rides the repository read one-to-one and resolves the UsageSummary', async () => {
    const repo = makeRepo();

    const result = await new UsageFuture({ parent: ADMIN, usageRepo: repo }).summary().resolve();

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toBe(SUMMARY);
    expect(repo.getSummary).toHaveBeenCalledTimes(1);
    expect(repo.getSummary).toHaveBeenCalledWith();
    expect(repo.getBreakdown).not.toHaveBeenCalled();
  });

  it('runs(query) and run(id) ride the repository reads, and a refusal answers as text that starts with its code', async () => {
    const repo = makeRepo();
    const usage = new UsageFuture({ parent: ADMIN, usageRepo: repo });
    const page = { ...RANGE, runs: [], nextCursor: '' };
    repo.listRuns.mockResolvedValue(page);
    repo.getRun.mockRejectedValue(new Error('usage/run-not-found: this account has no such run'));

    expect((await usage.runs({ ...RANGE, limit: 10 }).resolve()).unwrap()).toBe(page);
    expect(repo.listRuns).toHaveBeenCalledWith({ ...RANGE, limit: 10 });
    expect((await usage.run('r-1').resolve()).unwrapErr()).toBe('usage/run-not-found: this account has no such run');
    expect(repo.getRun).toHaveBeenCalledWith('r-1');
  });

  it('breakdown({ fromDt, toDt }) rides the repository read with the range verbatim', async () => {
    const repo = makeRepo();

    const result = await new UsageFuture({ parent: ADMIN, usageRepo: repo }).breakdown(RANGE).resolve();

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toBe(BREAKDOWN);
    expect(repo.getBreakdown).toHaveBeenCalledTimes(1);
    expect(repo.getBreakdown).toHaveBeenCalledWith(RANGE);
    expect(repo.getSummary).not.toHaveBeenCalled();
  });

  it('adds no client-side validation: an implausible range still reaches the repository verbatim', async () => {
    const repo = makeRepo();
    const implausible: UsageBreakdownInput = { fromDt: '2026-11-21', toDt: 'not-a-date' };

    const result = await new UsageFuture({ parent: ADMIN, usageRepo: repo }).breakdown(implausible).resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.getBreakdown).toHaveBeenCalledWith(implausible);
  });

  it('surfaces repository failures as err strings, never throwing', async () => {
    const failing: UsageRepository = {
      getSummary: vi.fn().mockRejectedValue(new Error('Service unavailable')),
      getBreakdown: vi.fn().mockRejectedValue(new Error(RANGE_FUTURE_MESSAGE)),
    };
    const future = new UsageFuture({ parent: ADMIN, usageRepo: failing });

    const summary = await future.summary().resolve();
    expect(summary.isErr()).toBe(true);
    if (summary.isErr()) {
      expect(summary.error).toBe('Service unavailable');
    }

    const breakdown = await future.breakdown(RANGE).resolve();
    expect(breakdown.isErr()).toBe(true);
    if (breakdown.isErr()) {
      expect(breakdown.error).toBe(RANGE_FUTURE_MESSAGE);
    }
  });

  it('stringifies a non-Error rejection', async () => {
    const future = new UsageFuture({
      parent: ADMIN,
      usageRepo: { getSummary: vi.fn().mockRejectedValue('plain refusal'), getBreakdown: vi.fn() },
    });

    const result = await future.summary().resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe('plain refusal');
    }
  });

  it('is never mediated: neither operation future dehydrates a command', () => {
    const future = new UsageFuture({ parent: ADMIN, usageRepo: makeRepo() });

    expect('dehydrate' in future.summary()).toBe(false);
    expect('dehydrate' in future.breakdown(RANGE)).toBe(false);
  });
});

describe('admin roots register the usage subject', () => {
  it('WaldeAdminBrowser.usage() returns the subject wired to the configured repository', async () => {
    const repo = makeRepo();
    const admin = new WaldeAdminBrowser({ usageRepo: repo as UsageRepository } as WaldeAdminBrowserConfig);

    const usage = admin.usage();

    expect(usage).toBeInstanceOf(UsageFuture);
    expect((await usage.summary().resolve()).unwrap()).toBe(SUMMARY);
    expect((await usage.breakdown(RANGE).resolve()).unwrap()).toBe(BREAKDOWN);
    expect(repo.getSummary).toHaveBeenCalledTimes(1);
    expect(repo.getBreakdown).toHaveBeenCalledTimes(1);
    expect(repo.getBreakdown).toHaveBeenCalledWith(RANGE);
  });

  it('WaldeAdmin.usage() returns the same subject on the node root', async () => {
    const repo = makeRepo();
    const admin = new WaldeAdmin({ usageRepo: repo as UsageRepository } as ConstructorParameters<typeof WaldeAdmin>[0]);

    const usage = admin.usage();

    expect(usage).toBeInstanceOf(UsageFuture);
    expect((await usage.summary().resolve()).unwrap()).toBe(SUMMARY);
    expect((await usage.breakdown(RANGE).resolve()).unwrap()).toBe(BREAKDOWN);
    expect(repo.getSummary).toHaveBeenCalledTimes(1);
    expect(repo.getBreakdown).toHaveBeenCalledTimes(1);
    expect(repo.getBreakdown).toHaveBeenCalledWith(RANGE);
  });
});

describe('the browser entry', () => {
  it('MakeWaldeAdmin wires usage().summary() to GET /v1/usage/summary behind the bearer token', async () => {
    const fetchImpl = vi.fn<FetchImplementation>().mockResolvedValue(
      envelopeResponse(200, { payload: { apiVersion: '2026-12-19', ...SUMMARY }, metadata: {} }),
    );

    const summary = await makeBrowserAdmin(fetchImpl).usage().summary().resolve();

    expect(summary.unwrap()).toEqual(SUMMARY);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe('https://api.walde.ai/v1/usage/summary');
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: expect.stringMatching(/^Bearer /) });
  });

  it('answers the workflows of the breakdown', async () => {
    const fetchImpl = vi.fn<FetchImplementation>().mockResolvedValue(
      envelopeResponse(200, { payload: { apiVersion: '2026-12-23', ...BREAKDOWN }, metadata: {} }),
    );

    const breakdown = await makeBrowserAdmin(fetchImpl).usage().breakdown(RANGE).resolve();

    expect(breakdown.unwrap()).toEqual(BREAKDOWN);
  });

  it('answers no workflows for a platform that does not name them', async () => {
    const { workflows: _workflows, ...older } = BREAKDOWN;
    const fetchImpl = vi.fn<FetchImplementation>().mockResolvedValue(
      envelopeResponse(200, { payload: { apiVersion: '2026-12-14', ...older }, metadata: {} }),
    );

    const breakdown = await makeBrowserAdmin(fetchImpl).usage().breakdown(RANGE).resolve();

    expect(breakdown.unwrap()).toEqual({ ...BREAKDOWN, workflows: [] });
  });

  it("surfaces a server 400's metadata.error as the Err string", async () => {
    const fetchImpl = vi.fn<FetchImplementation>().mockResolvedValue(
      envelopeResponse(400, { payload: {}, metadata: { error: RANGE_FUTURE_MESSAGE } }),
    );

    const breakdown = await makeBrowserAdmin(fetchImpl).usage().breakdown(RANGE).resolve();

    expect(breakdown.isErr()).toBe(true);
    if (breakdown.isErr()) {
      expect(breakdown.error).toBe(RANGE_FUTURE_MESSAGE);
    }
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe('https://api.walde.ai/v1/usage/breakdown?fromDt=2026-11-01&toDt=2026-11-21');
  });
});
