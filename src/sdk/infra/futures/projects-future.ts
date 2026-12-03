import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { Project } from '@/sdk/domain/entities/project';
import { ProjectRepository } from '@/sdk/domain/ports/out/project-repository';
import { ProjectFuture } from './project-future';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';

export class ProjectsFuture extends Future<Project[], WaldeAdmin> {
  private readonly mediator?: FutureMediator;

  constructor({ parent, projectsRepo, mediator }: { parent: WaldeAdmin; projectsRepo: ProjectRepository; mediator?: FutureMediator }) {
    super({ parent });
    this.projectsRepo = projectsRepo;
    this.mediator = mediator;
  }

  private projectsRepo: ProjectRepository;

  list(): ProjectsListFuture {
    return new ProjectsListFuture({ parent: this.parent, projectsRepo: this.projectsRepo, mediator: this.mediator });
  }

  create(params: { name: string; stages: Array<{ name: string; siteId: string }> }): ProjectFuture {
    const future = new ProjectFuture({ parent: this.parent, projectsRepo: this.projectsRepo });
    future.setCreateOperation(params);
    return future;
  }

  async resolve(): Promise<Result<Project[], string>> {
    return err('No operation specified');
  }
}

/**
 * The mediable `projects.list` future: `dehydrate()` emits the command
 * descriptor, `resolve()` offers it to the mediator first, and an absent,
 * declining, or failing mediator falls back to local execution. Project
 * records are data-only classes, so they cross the boundary losslessly.
 */
export class ProjectsListFuture extends Future<Project[], WaldeAdmin> implements MediableFuture {
  constructor({ parent, projectsRepo, mediator }: { parent: WaldeAdmin; projectsRepo: ProjectRepository; mediator?: FutureMediator }) {
    super({ parent });
    this.projectsRepo = projectsRepo;
    this.mediator = mediator;
  }

  private projectsRepo: ProjectRepository;
  private readonly mediator?: FutureMediator;

  dehydrate(): CommandDescriptor {
    return { op: 'projects.list', params: {} };
  }

  async resolve(): Promise<Result<Project[], string>> {
    const mediated = await consultMediator(this.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<Project[]>(mediated);
    }
    try {
      const projects = await this.projectsRepo.getAll();
      return ok(projects);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
