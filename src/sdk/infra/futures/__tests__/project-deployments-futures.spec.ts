import { describe, expect, it, vi } from 'vitest';

import type { ProjectChangesPage } from '@/sdk/domain/entities/project-change';
import type { StageDeployment } from '@/sdk/domain/entities/stage-deployment';
import { WaldeDeployError, WaldeSystemError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';
import type { ProjectRepository } from '@/sdk/domain/ports/out/project-repository';
import { ProjectChangesFuture } from '@/sdk/infra/futures/project-changes-future';
import { ProjectStageFuture } from '@/sdk/infra/futures/project-stage-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

const BASE = {
  deploymentId: '01KCMR4T2V8X6Z0B3D5F7H9K1M',
  stageName: 'prod',
  siteId: 'site-1',
  changeId: 'c0d4e77b2a6f9c1e5d3b8a0f4c7e2d6b9a1f3c58',
  title: 'Blog index paginates by 12',
  trigger: 'restore' as const,
  requestedAt: '2026-12-17T11:20:02.114Z',
};
const STARTED: StageDeployment = { ...BASE, state: 'in-progress' };
const DONE: StageDeployment = { ...BASE, state: 'completed', finishedAt: '2026-12-17T11:21:06.380Z', ui: 'published', cloudDeployId: null };
const PAGE: ProjectChangesPage = { stages: ['staging', 'prod'], changes: [], total: 0, nextBefore: null };

function makeRepo(overrides: Partial<ProjectDeploymentsRepository> = {}): ProjectDeploymentsRepository {
  return {
    listChanges: vi.fn(async () => PAGE),
    getChange: vi.fn(async () => ({ changeId: BASE.changeId, title: 't', message: 't', author: 'a', createdAt: 'x', deployments: {} })),
    startDeployment: vi.fn(async () => STARTED),
    listDeployments: vi.fn(async () => ({ deployments: [DONE], nextBefore: null })),
    getDeployment: vi.fn(async () => DONE),
    getLiveDeployment: vi.fn(async () => DONE),
    ...overrides,
  };
}

function admins(repo: ProjectDeploymentsRepository, projectsRepo?: ProjectRepository): Array<WaldeAdmin | WaldeAdminBrowser> {
  return [
    new WaldeAdmin({ projectDeploymentsRepo: repo, projectsRepo } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]),
    new WaldeAdminBrowser({ projectDeploymentsRepo: repo, projectsRepo } as unknown as WaldeAdminBrowserConfig),
  ];
}

describe('Deploy history admin futures', () => {
  it('navigation futures refuse direct resolution with WaldeUsageError', async () => {
    const repo = makeRepo();
    await expect(new ProjectChangesFuture({ deploymentsRepo: repo, projectId: 'p1' }).resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    await expect(new ProjectStageFuture({ deploymentsRepo: repo, projectId: 'p1', stageName: 'prod' }).resolve()).rejects.toBeInstanceOf(WaldeUsageError);
  });

  it('validates limit, before and changeId when the chain is built', () => {
    const project = admins(makeRepo())[0]!.project({ id: 'p1' });
    for (const limit of [0, 51, 1.5, Number.NaN, '3' as never]) {
      expect(() => project.changes().list({ limit })).toThrow(WaldeValidationError);
      expect(() => project.stage({ name: 'prod' }).deployments().list({ limit })).toThrow('limit must be an integer from 1 to 50.');
    }
    expect(() => project.changes().list({ limit: 20, before: 'xyz' })).toThrow(WaldeValidationError);
    expect(() => project.change({ changeId: 'c0d' })).toThrow(WaldeValidationError);
    expect(() => project.stage({ name: 'prod' }).deploy({ changeId: 'nothex!' })).toThrow(WaldeValidationError);
  });

  it('every chain hangs off the project on the node and the browser admin', async () => {
    const repo = makeRepo();
    for (const admin of admins(repo)) {
      const project = admin.project({ id: 'p1' });
      expect((await project.changes().list({ limit: 20, before: 'abcd' }).resolve()).unwrap()).toEqual(PAGE);
      expect((await project.change({ changeId: 'c0d4' }).get().resolve()).unwrap().changeId).toBe(BASE.changeId);
      expect((await project.stage({ name: 'prod' }).deployment().status().resolve()).unwrap()).toEqual(DONE);
      expect((await project.stage({ name: 'prod' }).deployment({ deploymentId: BASE.deploymentId }).status().resolve()).unwrap()).toEqual(DONE);
      expect((await project.stage({ name: 'prod' }).deployments().list({ limit: 20 }).resolve()).unwrap()).toEqual({ deployments: [DONE], nextBefore: null });
      expect((await project.stage({ name: 'prod' }).deploy({ changeId: 'c0d4e77' }).start()).unwrap()).toEqual(STARTED);
    }
    expect(repo.listChanges).toHaveBeenCalledWith({ projectId: 'p1', limit: 20, before: 'abcd' });
    expect(repo.getLiveDeployment).toHaveBeenCalledWith({ projectId: 'p1', stageName: 'prod' });
    expect(repo.getDeployment).toHaveBeenCalledWith({ projectId: 'p1', stageName: 'prod', deploymentId: BASE.deploymentId });
    expect(repo.startDeployment).toHaveBeenCalledWith({ projectId: 'p1', stageName: 'prod', changeId: 'c0d4e77' });
  });

  it('the stage accessor keeps add, update and remove', () => {
    const projectsRepo = { editStage: vi.fn() } as unknown as ProjectRepository;
    for (const admin of admins(makeRepo(), projectsRepo)) {
      const stage = admin.project({ id: 'p1' }).stage;
      expect(typeof stage.add).toBe('function');
      expect(typeof stage.update).toBe('function');
      expect(typeof stage.remove).toBe('function');
      expect(stage.add({ name: 'dev', siteId: 's' }).constructor.name).toBe('ProjectFuture');
    }
  });

  it('resolve() waits for the outcome; a refusal is a refused WaldeDeployError with the platform message', async () => {
    const repo = makeRepo({ getDeployment: vi.fn().mockResolvedValueOnce(STARTED).mockResolvedValueOnce(DONE) });
    const deploy = new ProjectStageFuture({ deploymentsRepo: repo, projectId: 'p1', stageName: 'prod', waitOptions: { sleep: async () => undefined } })
      .deploy({ changeId: 'c0d4e77' });
    expect((await deploy.resolve()).unwrap()).toEqual(DONE);

    const busy = 'deploy/busy: prod has a deployment in progress (01KCMQ9A1B2C3D4E5F6G7H8J9K); wait for it to end';
    const refusingRepo = makeRepo({
      startDeployment: vi.fn(async () => { throw new WaldeValidationError(busy, { statusCode: 409 }); }),
    });
    const refused = await new ProjectStageFuture({ deploymentsRepo: refusingRepo, projectId: 'p1', stageName: 'prod' })
      .deploy({ changeId: 'c0d4e77' }).resolve();
    const error = refused.unwrapErr();
    expect(error).toBeInstanceOf(WaldeDeployError);
    expect(error).toMatchObject({ outcome: 'refused', deploymentId: '', message: busy });

    const brokenRepo = makeRepo({ startDeployment: vi.fn(async () => { throw new WaldeSystemError('boom', { statusCode: 500 }); }) });
    const broken = await new ProjectStageFuture({ deploymentsRepo: brokenRepo, projectId: 'p1', stageName: 'prod' })
      .deploy({ changeId: 'c0d4e77' }).start();
    expect(broken.unwrapErr()).toBeInstanceOf(WaldeSystemError);
  });
});
