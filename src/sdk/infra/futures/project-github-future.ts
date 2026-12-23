import { Future, Result } from '@/std';

import type { GitHubConnectInput, GitHubConnection } from '@/sdk/domain/entities/github';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { GitHubIntegrationRepository } from '@/sdk/domain/ports/out/github-integration-repository';

import { GitHubOperationFuture } from './github-future';
import { validateConnectInput } from './github-params';

export interface ProjectGitHubFutureParams {
  readonly githubRepo: GitHubIntegrationRepository;
  readonly projectId: string;
}

/**
 * `project({ id }).github()` (spec issues/2026-12-18-github-integration,
 * spec-02): the project's connection to one branch of a GitHub repository.
 * `connect`, `sync` and `replaceBranch` resolve when the sync has started,
 * not when it ends: poll `get()` for the outcome. Never mediated.
 */
export class ProjectGitHubFuture extends Future<never, never> {
  constructor(private readonly params: ProjectGitHubFutureParams) {
    super({ parent: undefined as never });
  }

  /** The connection, or `null` when the project is not connected (`GET /v1/projects/{id}/github`). */
  get(): GitHubOperationFuture<GitHubConnection | null> {
    return new GitHubOperationFuture(() => this.params.githubRepo.getConnection({ projectId: this.params.projectId }));
  }

  /**
   * Connects the project to a new or an existing repository and starts the
   * first sync (`PUT /v1/projects/{id}/github`); answers the connection in
   * `syncing`.
   */
  connect(input: GitHubConnectInput): GitHubOperationFuture<GitHubConnection> {
    const connect = validateConnectInput(input);
    return new GitHubOperationFuture(() => this.params.githubRepo.connect({ projectId: this.params.projectId, connect }));
  }

  /** Starts a sync of both sides, the hub's Try again (`POST /v1/projects/{id}/github/syncs`). */
  sync(): GitHubOperationFuture<GitHubConnection> {
    return new GitHubOperationFuture(() => this.params.githubRepo.startSync({ projectId: this.params.projectId, mode: 'sync' }));
  }

  /** Starts a replace: the branch on GitHub is made to match Walde's `main`. */
  replaceBranch(): GitHubOperationFuture<GitHubConnection> {
    return new GitHubOperationFuture(() => this.params.githubRepo.startSync({ projectId: this.params.projectId, mode: 'replace' }));
  }

  /** Disconnects the project; nothing is deleted on GitHub (`DELETE /v1/projects/{id}/github`). */
  disconnect(): GitHubOperationFuture<void> {
    return new GitHubOperationFuture(() => this.params.githubRepo.disconnect({ projectId: this.params.projectId }));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError(
      'ProjectGitHubFuture is a navigation future and cannot be resolved directly. Call .get(), .connect(input), .sync(), .replaceBranch() or .disconnect().',
    );
  }
}
