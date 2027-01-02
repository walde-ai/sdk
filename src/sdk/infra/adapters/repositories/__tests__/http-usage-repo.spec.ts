import { describe, it, expect, vi } from 'vitest';

import { HttpUsageRepository } from '@/sdk/infra/adapters/repositories/http-usage-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { WaldeValidationError } from '@/sdk/domain/errors';

/**
 * The HTTP usage repository's two reads (spec
 * issues/2026-11-14-plan-included-usage): each is one `GET` under
 * `/v1/usage`; the wire payload passes through as the SDK entity with the
 * dated contract's `apiVersion` stamp dropped; the range rides the
 * breakdown's query string verbatim (the repository adds no client-side
 * validation); and the HTTP client's mapped server refusal rejects
 * untouched.
 */

/** One credit is 1,000,000 micro-credits — the fixture below is the mockup's canonical wallet. */
const CREDIT = 1000000;

const PERIOD_START_MS = Date.UTC(2026, 10, 1);
const PERIOD_END_MS = Date.UTC(2026, 11, 1);

/** Two allowance items of the 2026-12-14 contract: a model selector past its boundary and a daily-average storage allowance. */
const WIRE_ALLOWANCE_ITEMS = [
    {
      category: 'inference',
      selector: 'claude-sonnet-5',
      unit: 'inputTokens',
      label: 'claude-sonnet-5 · input tokens',
      allowance: 1000000,
      consumed: 1380000,
      overageMicroCredits: 0,
      displayUnit: 'M tokens',
      displayFactor: 1000000,
      basis: 'total',
    },
    {
      category: 'storage',
      selector: '*',
      unit: 'bytes',
      label: 'Storage',
      allowance: 600000000000,
      consumed: 126000000000,
      overageMicroCredits: 0,
      displayUnit: 'GB',
      displayFactor: 1000000000,
      basis: 'daily-average',
    },
  ];

const WIRE_SUMMARY = {
  apiVersion: '2026-12-14',
  periodStart: PERIOD_START_MS,
  periodEnd: PERIOD_END_MS,
  includedMicroCredits: 200 * CREDIT,
  includedExpiresAt: PERIOD_END_MS,
  purchasedMicroCredits: 80 * CREDIT,
  purchasedExpiresAt: 0,
  usedMicroCredits: 142340000,
  allowances: { storageGb: 20, egressGb: 100, projects: 5, apiRequests: 10000, apiComputeGbHours: 2 },
  allowanceItems: WIRE_ALLOWANCE_ITEMS,
  activeProjects: 2,
};

const WIRE_BREAKDOWN = {
  apiVersion: '2026-12-23',
  fromDt: '2026-11-01',
  toDt: '2026-11-21',
  agents: [
    // The coder's usage was partly included in the plan: 30.40 credits were charged.
    { agentSlug: 'coder', microCredits: 100 * CREDIT, overageMicroCredits: 30400000 },
    { agentSlug: 'product-manager', microCredits: 37480000, overageMicroCredits: 37480000 },
  ],
  projects: [
    {
      projectId: 'proj-1',
      projectName: 'Acme Site',
      items: [
        {
          category: 'storage',
          quantities: { bytes: 4500000000 },
          allowance: { bytes: 20000000000 },
          includedQuantities: { bytes: 4500000000 },
          overageQuantities: { bytes: 0 },
          overageMicroCredits: 0,
        },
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
  // Counted in the lines above already, so the total leaves it out.
  workflows: [{ projectId: 'proj-1', projectName: 'Acme Site', workflow: 'refund-request', microCredits: 2410000 }],
  // The two agent lines plus the project's overage: 100,000,000 + 37,480,000 + 4,860,000.
  totalMicroCredits: 142340000,
};

function makeRepo(reply: Record<string, unknown>): {
  repo: HttpUsageRepository;
  get: ReturnType<typeof vi.fn>;
} {
  const get = vi.fn().mockResolvedValue({ payload: reply });
  const httpClient = { get } as unknown as AdminHttpClient;
  return { repo: new HttpUsageRepository(new ApiClient(httpClient)), get };
}

describe('HttpUsageRepository', () => {
  it('getSummary reads GET /v1/usage/summary and answers the entity without the wire version stamp', async () => {
    const { repo, get } = makeRepo(WIRE_SUMMARY);

    const summary = await repo.getSummary();

    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toBe('/v1/usage/summary');
    expect(summary).toEqual({
      periodStart: PERIOD_START_MS,
      periodEnd: PERIOD_END_MS,
      includedMicroCredits: 200000000,
      includedExpiresAt: PERIOD_END_MS,
      purchasedMicroCredits: 80000000,
      purchasedExpiresAt: 0,
      usedMicroCredits: 142340000,
      allowances: { storageGb: 20, egressGb: 100, projects: 5, apiRequests: 10000, apiComputeGbHours: 2 },
      allowanceItems: WIRE_ALLOWANCE_ITEMS,
      activeProjects: 2,
      planName: '',
    });
    expect('apiVersion' in summary).toBe(false);
  });

  it('getSummary reads the 2026-12-19 contract as a superset: planName passes through, and a v2 answer reads as the empty string', async () => {
    const { repo } = makeRepo({ ...WIRE_SUMMARY, apiVersion: '2026-12-19', planName: 'Pro' });

    const summary = await repo.getSummary();

    expect(summary.planName).toBe('Pro');
    expect(summary.activeProjects).toBe(2);
    expect('apiVersion' in summary).toBe(false);
  });

  it('getBreakdown reads GET /v1/usage/breakdown with the range as the fromDt/toDt query string', async () => {
    const { repo, get } = makeRepo(WIRE_BREAKDOWN);

    const breakdown = await repo.getBreakdown({ fromDt: '2026-11-01', toDt: '2026-11-21' });

    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toBe('/v1/usage/breakdown?fromDt=2026-11-01&toDt=2026-11-21');
    expect(breakdown).toEqual({
      fromDt: '2026-11-01',
      toDt: '2026-11-21',
      agents: WIRE_BREAKDOWN.agents,
      projects: WIRE_BREAKDOWN.projects,
      workflows: WIRE_BREAKDOWN.workflows,
      totalMicroCredits: 142340000,
    });
    expect('apiVersion' in breakdown).toBe(false);
  });

  it('listRuns reads GET /v1/usage/runs with what the caller named, and nothing else', async () => {
    const { repo, get } = makeRepo({ apiVersion: '2026-12-31', fromDt: '2026-12-28', toDt: '2026-12-28', runs: [], nextCursor: 'next' });

    expect(await repo.listRuns({ fromDt: '2026-12-28', toDt: '2026-12-28' })).toEqual({ fromDt: '2026-12-28', toDt: '2026-12-28', runs: [], nextCursor: 'next' });
    await repo.listRuns({ fromDt: '2026-12-28', toDt: '2026-12-28', projectId: undefined, agentSlug: 'tenant/support', limit: 1_000, cursor: 'a+b' });
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      '/v1/usage/runs?fromDt=2026-12-28&toDt=2026-12-28',
      '/v1/usage/runs?fromDt=2026-12-28&toDt=2026-12-28&agentSlug=tenant%2Fsupport&limit=1000&cursor=a%2Bb',
    ]);
  });

  it('getRun reads one run by its id, and never asks for the list instead', async () => {
    const { repo, get } = makeRepo({ apiVersion: '2026-12-31', runId: 'r/1', microCredits: 3 });

    expect(await repo.getRun('r/1')).toEqual({ runId: 'r/1', microCredits: 3 });
    expect(get.mock.calls.map(([path]) => path)).toEqual(['/v1/usage/runs/r%2F1']);
    await expect(repo.getRun('')).rejects.toThrow('usage/invalid-run-id: the id of a run is empty');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('getBreakdown answers no workflows when an older platform omits them', async () => {
    const { workflows: _workflows, ...older } = WIRE_BREAKDOWN;
    const { repo } = makeRepo({ ...older, apiVersion: '2026-12-14' });

    const breakdown = await repo.getBreakdown({ fromDt: '2026-11-01', toDt: '2026-11-21' });

    expect(breakdown.workflows).toEqual([]);
    expect(breakdown.projects).toEqual(WIRE_BREAKDOWN.projects);
  });

  it('adds no client-side validation: an implausible range still reaches the query string verbatim', async () => {
    const { repo, get } = makeRepo(WIRE_BREAKDOWN);

    await repo.getBreakdown({ fromDt: '2026-11-21', toDt: 'not-a-date' });

    expect(get.mock.calls[0]?.[0]).toBe('/v1/usage/breakdown?fromDt=2026-11-21&toDt=not-a-date');
  });

  it("rejects with the HTTP client's mapped server message, untouched", async () => {
    const message = 'usage/range-future: toDt must not be later than today (UTC)';
    const get = vi.fn().mockRejectedValue(new WaldeValidationError(message));
    const httpClient = { get } as unknown as AdminHttpClient;
    const repo = new HttpUsageRepository(new ApiClient(httpClient));

    await expect(repo.getBreakdown({ fromDt: '2026-11-01', toDt: '2026-12-31' })).rejects.toThrow(message);
  });
});
