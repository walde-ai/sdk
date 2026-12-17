import { describe, expect, it, vi } from 'vitest';

import type { StageDeployment } from '@/sdk/domain/entities/stage-deployment';
import { WaldeDeployError } from '@/sdk/domain/errors';
import { AwaitStageDeploymentOutcome } from '@/sdk/domain/interactors/deploy/await-stage-deployment-outcome';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

const BASE = {
  deploymentId: '01KCMR4T2V8X6Z0B3D5F7H9K1M',
  stageName: 'prod',
  siteId: 'site-1',
  changeId: 'c0d4e77b2a6f9c1e5d3b8a0f4c7e2d6b9a1f3c58',
  title: 'Blog index paginates by 12',
  trigger: 'restore' as const,
  requestedAt: '2026-12-17T11:20:02.114Z',
};
const RUNNING: StageDeployment = { ...BASE, state: 'in-progress' };
const DONE: StageDeployment = { ...BASE, state: 'completed', finishedAt: '2026-12-17T11:21:06.380Z', ui: 'published', cloudDeployId: null };
const FAILED: StageDeployment = {
  ...BASE, state: 'failed', finishedAt: '2026-12-17T11:20:50.000Z', reason: 'ui-build', message: 'npm ci exited with code 1', ui: 'not-published', cloudDeployId: null,
};

function repo(reads: Array<StageDeployment | Error>): ProjectDeploymentsRepository {
  const getDeployment = vi.fn(async () => {
    const next = reads.shift();
    if (next === undefined) throw new Error('no more reads');
    if (next instanceof Error) throw next;
    return next;
  });
  return { getDeployment } as unknown as ProjectDeploymentsRepository;
}

const input = { projectId: 'p-1', stageName: 'prod', deploymentId: BASE.deploymentId };

describe('AwaitStageDeploymentOutcome', () => {
  it('polls every five seconds until the deployment completes', async () => {
    const sleep = vi.fn(async () => undefined);
    const outcome = await new AwaitStageDeploymentOutcome(repo([RUNNING, RUNNING, DONE]), { sleep }).execute(input);
    expect(outcome).toEqual(DONE);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(5_000);
  });

  it('throws a failed WaldeDeployError with the reason and message of a failed deployment', async () => {
    const error = await new AwaitStageDeploymentOutcome(repo([RUNNING, FAILED]), { sleep: async () => undefined })
      .execute(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WaldeDeployError);
    expect(error).toMatchObject({ outcome: 'failed', deploymentId: BASE.deploymentId, reason: 'ui-build', message: 'ui-build: npm ci exited with code 1' });
  });

  it('tolerates two failed reads and gives up as unknown on the third in a row', async () => {
    const recovered = await new AwaitStageDeploymentOutcome(
      repo([new Error('a'), new Error('b'), RUNNING, new Error('c'), DONE]),
      { sleep: async () => undefined },
    ).execute(input);
    expect(recovered).toEqual(DONE);

    const error = await new AwaitStageDeploymentOutcome(
      repo([new Error('a'), new Error('b'), new Error('network down')]),
      { sleep: async () => undefined },
    ).execute(input).catch((e: unknown) => e);
    expect(error).toMatchObject({ outcome: 'unknown', deploymentId: BASE.deploymentId });
    expect((error as Error).message).toContain('network down');
  });
});
