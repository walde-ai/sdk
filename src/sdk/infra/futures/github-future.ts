import { Future, Result, err, ok } from '@/std';

import type {
  GitHubAuthorization,
  GitHubAuthorizationCompletion,
  GitHubAuthorizationInput,
  GitHubInstallation,
  GitHubRepositorySummary,
} from '@/sdk/domain/entities/github';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { GitHubIntegrationRepository } from '@/sdk/domain/ports/out/github-integration-repository';

import {
  requireGitHubText,
  validateAuthorizationInput,
  validateRepositoryQuery,
  validateReturnTo,
} from './github-params';

export interface GitHubFutureParams {
  readonly githubRepo: GitHubIntegrationRepository;
}

function refuse(name: string, next: string): never {
  throw new WaldeUsageError(`${name} is a navigation future and cannot be resolved directly. Call ${next}.`);
}

/**
 * A GitHub leaf: one repository call, run by `resolve()`. A refusal resolves
 * to `err(WaldeGithubError)`, a platform without the routes to
 * `err(WaldeConfigurationError)`, and anything else to its `WaldeError`.
 */
export class GitHubOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `github().authorization()`: navigation to the caller's GitHub authorization. */
export class GitHubAuthorizationFuture extends Future<never, never> {
  constructor(private readonly params: GitHubFutureParams) {
    super({ parent: undefined as never });
  }

  /** The caller's live authorization, or `null` (`GET /v1/github/authorization`). */
  get(): GitHubOperationFuture<GitHubAuthorization | null> {
    return new GitHubOperationFuture(() => this.params.githubRepo.getAuthorization());
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('GitHubAuthorizationFuture', '.get()');
  }
}

/** `github().installations()`: navigation to the tenant's installations. */
export class GitHubInstallationsFuture extends Future<never, never> {
  constructor(private readonly params: GitHubFutureParams) {
    super({ parent: undefined as never });
  }

  /** The installations of the environment's App linked to the tenant (`GET /v1/github/installations`). */
  list(): GitHubOperationFuture<GitHubInstallation[]> {
    return new GitHubOperationFuture(() => this.params.githubRepo.listInstallations());
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('GitHubInstallationsFuture', '.list()');
  }
}

/** `github().installation({ installationId }).repositories()`: navigation to what one installation reaches. */
export class GitHubRepositoriesFuture extends Future<never, never> {
  constructor(private readonly params: GitHubFutureParams & { readonly installationId: string }) {
    super({ parent: undefined as never });
  }

  /**
   * The repositories whose name holds `query`, case-insensitively, at most
   * 100; `""` lists them all.
   */
  list(params: { query: string }): GitHubOperationFuture<GitHubRepositorySummary[]> {
    const query = validateRepositoryQuery(params?.query);
    return new GitHubOperationFuture(() =>
      this.params.githubRepo.listRepositories({ installationId: this.params.installationId, query }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('GitHubRepositoriesFuture', '.list({ query })');
  }
}

/** `github().installation({ installationId })`: navigation to one installation. */
export class GitHubInstallationFuture extends Future<never, never> {
  constructor(private readonly params: GitHubFutureParams & { readonly installationId: string }) {
    super({ parent: undefined as never });
  }

  repositories(): GitHubRepositoriesFuture {
    return new GitHubRepositoriesFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('GitHubInstallationFuture', '.repositories()');
  }
}

/**
 * `admin.github()` (spec issues/2026-12-18-github-integration, spec-02): the
 * tenant's side of the GitHub integration, for root users. Never mediated:
 * every read goes to the network.
 */
export class GitHubFuture extends Future<never, never> {
  constructor(private readonly params: GitHubFutureParams) {
    super({ parent: undefined as never });
  }

  /**
   * GitHub's install page for the environment's App, which returns to the
   * hub's `/github/callback`. `returnTo` is the hub path to come back to, or
   * `cli`.
   */
  installUrl(params: { returnTo: string }): GitHubOperationFuture<{ url: string }> {
    const returnTo = validateReturnTo(params?.returnTo);
    return new GitHubOperationFuture(async () => ({ url: await this.params.githubRepo.getInstallUrl({ returnTo }) }));
  }

  /** GitHub's authorize page for the environment's App; `returnTo` as for {@link installUrl}. */
  authorizeUrl(params: { returnTo: string }): GitHubOperationFuture<{ url: string }> {
    const returnTo = validateReturnTo(params?.returnTo);
    return new GitHubOperationFuture(async () => ({ url: await this.params.githubRepo.getAuthorizeUrl({ returnTo }) }));
  }

  /** Proves and links what GitHub's return to `/github/callback` carried (`POST /v1/github/authorizations`). */
  completeAuthorization(input: GitHubAuthorizationInput): GitHubOperationFuture<GitHubAuthorizationCompletion> {
    const body = validateAuthorizationInput(input);
    return new GitHubOperationFuture(() => this.params.githubRepo.completeAuthorization(body));
  }

  authorization(): GitHubAuthorizationFuture {
    return new GitHubAuthorizationFuture(this.params);
  }

  installations(): GitHubInstallationsFuture {
    return new GitHubInstallationsFuture(this.params);
  }

  installation(params: { installationId: string }): GitHubInstallationFuture {
    return new GitHubInstallationFuture({
      ...this.params,
      installationId: requireGitHubText(params?.installationId, 'installationId'),
    });
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse(
      'GitHubFuture',
      '.installUrl({ returnTo }), .authorizeUrl({ returnTo }), .completeAuthorization(input), .authorization(), .installations() or .installation({ installationId })',
    );
  }
}
