import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { Project, ProjectState } from '@/sdk/domain/entities/project';
import { ProjectRepository } from '@/sdk/domain/ports/out/project-repository';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';
import type { GitHubIntegrationRepository } from '@/sdk/domain/ports/out/github-integration-repository';
import type { StripeRepository } from '@/sdk/domain/ports/out/stripe-repository';
import type { WhatsAppRepository } from '@/sdk/domain/ports/out/whatsapp-repository';

import { requireText, validateChangeId } from './deploy-history-params';
import { ProjectChangeFuture } from './project-change-future';
import { ProjectChangesFuture } from './project-changes-future';
import { ProjectStageFuture } from './project-stage-future';
import { ProjectGitHubFuture } from './project-github-future';
import { ProjectStripeFuture } from './stripe-future';
import { ProjectWhatsAppFuture } from './whatsapp-future';

const INITIAL_POLL_INTERVAL_MS = 500;
const MAX_POLL_INTERVAL_MS = 5000;

type ProjectOperation = 'create' | 'get' | 'ready' | 'stage.add' | 'stage.update' | 'stage.remove';

export class ProjectFuture extends Future<Project, WaldeAdmin> {
  private operation: ProjectOperation | null = null;
  private projectId?: string;
  private readyTimeoutMs?: number;
  private createParams?: { name: string; stages: Array<{ name: string; siteId: string }> };
  private stageData?: Record<string, unknown>;

  constructor({ parent, projectsRepo, projectId, deploymentsRepo, githubRepo, whatsappRepo, stripeRepo }: {
    parent: WaldeAdmin;
    projectsRepo: ProjectRepository;
    projectId?: string;
    deploymentsRepo?: ProjectDeploymentsRepository;
    githubRepo?: GitHubIntegrationRepository;
    whatsappRepo?: WhatsAppRepository;
    stripeRepo?: StripeRepository;
  }) {
    super({ parent });
    this.projectsRepo = projectsRepo;
    this.projectId = projectId;
    this.deploymentsRepo = deploymentsRepo;
    this.githubRepo = githubRepo;
    this.whatsappRepo = whatsappRepo;
    this.stripeRepo = stripeRepo;
  }

  private projectsRepo: ProjectRepository;
  private deploymentsRepo?: ProjectDeploymentsRepository;
  private githubRepo?: GitHubIntegrationRepository;
  private whatsappRepo?: WhatsAppRepository;
  private stripeRepo?: StripeRepository;

  setCreateOperation(params: { name: string; stages: Array<{ name: string; siteId: string }> }): void {
    this.operation = 'create';
    this.createParams = params;
  }

  get(): ProjectFuture {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for get operation');
    }
    const future = new ProjectFuture({ parent: this.parent, projectsRepo: this.projectsRepo, projectId: this.projectId });
    future.operation = 'get';
    return future;
  }

  ready(params: { timeoutMs: number }): ProjectFuture {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for ready operation');
    }
    const future = new ProjectFuture({ parent: this.parent, projectsRepo: this.projectsRepo, projectId: this.projectId });
    future.operation = 'ready';
    future.readyTimeoutMs = params.timeoutMs;
    return future;
  }

  /**
   * The project's stages. Called with `{ name }` it navigates to one stage's
   * deployments; its `add`, `update` and `remove` members edit the stages.
   */
  get stage(): ProjectStageAccessor {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for stage operations');
    }
    const projectId = this.projectId;
    const controller = new StageController(this.parent, this.projectsRepo, projectId);
    const navigate = (params: { name: string }): ProjectStageFuture => new ProjectStageFuture({
      deploymentsRepo: this.requireDeploymentsRepo(),
      projectId,
      stageName: requireText(params?.name, 'name'),
      ...(this.whatsappRepo ? { whatsappRepo: this.whatsappRepo } : {}),
      ...(this.stripeRepo ? { stripeRepo: this.stripeRepo } : {}),
    });
    return Object.assign(navigate, {
      add: controller.add.bind(controller),
      update: controller.update.bind(controller),
      remove: controller.remove.bind(controller),
    });
  }

  /** The project's recorded changes, newest first. */
  changes(): ProjectChangesFuture {
    return new ProjectChangesFuture({ deploymentsRepo: this.requireDeploymentsRepo(), projectId: this.requireProjectId() });
  }

  /** One recorded change, by its id or a prefix of 4 to 40 hexadecimal characters. */
  change(params: { changeId: string }): ProjectChangeFuture {
    return new ProjectChangeFuture({
      deploymentsRepo: this.requireDeploymentsRepo(),
      projectId: this.requireProjectId(),
      changeId: validateChangeId(params?.changeId, 'changeId'),
    });
  }

  /** The WhatsApp numbers of the project's stages (spec issues/2026-12-23-whatsapp-connector, spec-01). Never mediated. */
  whatsapp(): ProjectWhatsAppFuture {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for WhatsApp operations');
    }
    if (!this.whatsappRepo) {
      throw new WaldeConfigurationError('This admin client has no WhatsApp repository configured.');
    }
    return new ProjectWhatsAppFuture({ whatsappRepo: this.whatsappRepo, projectId: this.projectId });
  }

  /** The Stripe accounts of the project's stages (spec issues/2026-12-23-stripe-connector, spec-01). Never mediated. */
  stripe(): ProjectStripeFuture {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for Stripe operations');
    }
    if (!this.stripeRepo) {
      throw new WaldeConfigurationError('This admin client has no Stripe repository configured.');
    }
    return new ProjectStripeFuture({ stripeRepo: this.stripeRepo, projectId: this.projectId });
  }

  /**
   * The project's GitHub connection (spec
   * issues/2026-12-18-github-integration, spec-02): `get`, `connect`,
   * `sync`, `replaceBranch` and `disconnect`. Never mediated.
   */
  github(): ProjectGitHubFuture {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for GitHub operations');
    }
    if (!this.githubRepo) {
      throw new WaldeConfigurationError('This admin client has no GitHub repository configured.');
    }
    return new ProjectGitHubFuture({ githubRepo: this.githubRepo, projectId: this.projectId });
  }

  private requireProjectId(): string {
    if (!this.projectId) {
      throw new WaldeConfigurationError('Project ID required for deploy history operations');
    }
    return this.projectId;
  }

  private requireDeploymentsRepo(): ProjectDeploymentsRepository {
    if (!this.deploymentsRepo) {
      throw new WaldeConfigurationError('This admin client has no deploy history repository configured.');
    }
    return this.deploymentsRepo;
  }

  async resolve(): Promise<Result<Project, string>> {
    if (!this.operation) {
      return err('No operation specified');
    }

    switch (this.operation) {
      case 'create': {
        if (!this.createParams) {
          return err('Create params required');
        }
        try {
          const project = await this.projectsRepo.create(this.createParams);
          return ok(project);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'get': {
        if (!this.projectId) {
          return err('Project ID required for get operation');
        }
        try {
          const project = await this.projectsRepo.get(this.projectId);
          return ok(project);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'ready': {
        if (!this.projectId) {
          return err('Project ID required for ready operation');
        }
        if (this.readyTimeoutMs === undefined) {
          return err('Timeout is required for ready operation');
        }
        return await this.pollUntilActive(this.projectId, this.readyTimeoutMs);
      }
      case 'stage.add':
      case 'stage.update':
      case 'stage.remove': {
        if (!this.projectId) {
          return err('Project ID required for stage operation');
        }
        if (!this.stageData) {
          return err('Stage data required for stage operation');
        }
        try {
          const project = await this.projectsRepo.editStage(this.projectId, this.operation, this.stageData);
          return ok(project);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      default:
        return err(`Unknown operation: ${this.operation}`);
    }
  }

  private async pollUntilActive(projectId: string, timeoutMs: number): Promise<Result<Project, string>> {
    const startTime = Date.now();
    let intervalMs = INITIAL_POLL_INTERVAL_MS;

    while (true) {
      const elapsed = Date.now() - startTime;
      if (elapsed >= timeoutMs) {
        return err('Timed out waiting for project to become ACTIVE');
      }

      try {
        const project = await this.projectsRepo.get(projectId);
        if (project.state === 'ACTIVE') {
          return ok(project);
        }
        if (project.state === 'ERROR') {
          return err('Project provisioning failed with ERROR state');
        }
      } catch (e: unknown) {
        // transient errors during polling are ignored
      }

      await new Promise(resolve => setTimeout(resolve, intervalMs));
      intervalMs = Math.min(intervalMs * 2, MAX_POLL_INTERVAL_MS);
    }
  }
}

/**
 * `project({ id }).stage`: callable with `{ name }` to navigate to a stage,
 * and carrying the stage edits `add`, `update` and `remove`.
 */
export type ProjectStageAccessor = ((params: { name: string }) => ProjectStageFuture)
  & Pick<StageController, 'add' | 'update' | 'remove'>;

class StageController {
  constructor(
    private readonly parent: WaldeAdmin,
    private readonly projectsRepo: ProjectRepository,
    private readonly projectId: string
  ) {}

  add(params: { name: string; siteId: string }): ProjectFuture {
    const future = new ProjectFuture({ parent: this.parent, projectsRepo: this.projectsRepo, projectId: this.projectId });
    future['operation'] = 'stage.add';
    future['stageData'] = params as unknown as Record<string, unknown>;
    return future;
  }

  update(params: { name: string; newName?: string; newSiteId?: string }): ProjectFuture {
    const future = new ProjectFuture({ parent: this.parent, projectsRepo: this.projectsRepo, projectId: this.projectId });
    future['operation'] = 'stage.update';
    future['stageData'] = params as unknown as Record<string, unknown>;
    return future;
  }

  remove(params: { name: string }): ProjectFuture {
    const future = new ProjectFuture({ parent: this.parent, projectsRepo: this.projectsRepo, projectId: this.projectId });
    future['operation'] = 'stage.remove';
    future['stageData'] = params as unknown as Record<string, unknown>;
    return future;
  }
}
