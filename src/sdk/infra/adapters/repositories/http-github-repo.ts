import type {
  GitHubAuthorization,
  GitHubAuthorizationCompletion,
  GitHubAuthorizationInput,
  GitHubConnectInput,
  GitHubConnection,
  GitHubInstallation,
  GitHubRepositorySummary,
  GitHubSyncMode,
} from '@/sdk/domain/entities/github';
import { WaldeConfigurationError, WaldeGithubError, isWaldeGithubErrorReason } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { GitHubIntegrationRepository } from '@/sdk/domain/ports/out/github-integration-repository';

import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a GitHub call on a platform without the routes. */
export const GITHUB_UNSUPPORTED_MESSAGE = 'This platform version has no GitHub integration.';

const CODE_PATTERN = /^github\/([a-z0-9-]+)(?::\s*([\s\S]*))?$/;

/**
 * {@link GitHubIntegrationRepository} over the Walde API (spec
 * issues/2026-12-18-github-integration, spec-02). Every answer is the
 * standard envelope; the repository unwraps the member each route names. A
 * refusal's `metadata.error` is `github/<reason>: <sentence>`: a listed
 * reason becomes a `WaldeGithubError` whose message is the sentence (the
 * whole text when it has none), and the API Gateway's answer to an unknown
 * route (a `404`, or a `403` "Missing Authentication Token", without the
 * envelope) becomes a `WaldeConfigurationError`. Every other failure, an
 * unknown code included, propagates untouched.
 */
export class HttpGitHubRepository implements GitHubIntegrationRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async getInstallUrl(input: { returnTo: string }): Promise<string> {
    const data = await this.call(() =>
      this.backend.get<{ url: string }>(`/v1/github/install-url?returnTo=${encodeURIComponent(input.returnTo)}`));
    return data.url;
  }

  async getAuthorizeUrl(input: { returnTo: string }): Promise<string> {
    const data = await this.call(() =>
      this.backend.get<{ url: string }>(`/v1/github/authorize-url?returnTo=${encodeURIComponent(input.returnTo)}`));
    return data.url;
  }

  async completeAuthorization(input: GitHubAuthorizationInput): Promise<GitHubAuthorizationCompletion> {
    const data = await this.call(() =>
      this.backend.post<GitHubAuthorizationCompletion>('/v1/github/authorizations', {
        code: input.code,
        state: input.state,
        installationId: input.installationId,
        setupAction: input.setupAction,
      }));
    return {
      returnTo: data.returnTo,
      installation: data.installation === null ? null : this.installation(data.installation),
      requestedAccount: data.requestedAccount,
      requested: data.requested,
    };
  }

  async getAuthorization(): Promise<GitHubAuthorization | null> {
    const data = await this.call(() =>
      this.backend.get<{ authorization: GitHubAuthorization | null }>('/v1/github/authorization'));
    return data.authorization === null
      ? null
      : { login: data.authorization.login, expiresAt: data.authorization.expiresAt };
  }

  async listInstallations(): Promise<GitHubInstallation[]> {
    const data = await this.call(() =>
      this.backend.get<{ installations: GitHubInstallation[] }>('/v1/github/installations'));
    return data.installations.map((installation) => this.installation(installation));
  }

  async listRepositories(input: { installationId: string; query: string }): Promise<GitHubRepositorySummary[]> {
    const data = await this.call(() =>
      this.backend.get<{ repositories: GitHubRepositorySummary[] }>(
        `/v1/github/installations/${encodeURIComponent(input.installationId)}/repositories?query=${encodeURIComponent(input.query)}`,
      ));
    return data.repositories.map((repository) => ({
      fullName: repository.fullName,
      private: repository.private,
      defaultBranch: repository.defaultBranch,
    }));
  }

  async getConnection(input: { projectId: string }): Promise<GitHubConnection | null> {
    const data = await this.call(() =>
      this.backend.get<{ connection: GitHubConnection | null }>(this.projectPath(input.projectId)));
    return data.connection === null ? null : this.connection(data.connection);
  }

  async connect(input: { projectId: string; connect: GitHubConnectInput }): Promise<GitHubConnection> {
    const data = await this.call(() =>
      this.backend.put<{ connection: GitHubConnection }>(this.projectPath(input.projectId), {
        installationId: input.connect.installationId,
        repository: input.connect.repository,
        branch: input.connect.branch,
      }));
    return this.connection(data.connection);
  }

  async startSync(input: { projectId: string; mode: GitHubSyncMode }): Promise<GitHubConnection> {
    const data = await this.call(() =>
      this.backend.post<{ connection: GitHubConnection }>(`${this.projectPath(input.projectId)}/syncs`, { mode: input.mode }));
    return this.connection(data.connection);
  }

  async disconnect(input: { projectId: string }): Promise<void> {
    await this.call(() => this.backend.delete<unknown>(this.projectPath(input.projectId)));
  }

  private projectPath(projectId: string): string {
    return `/v1/projects/${encodeURIComponent(projectId)}/github`;
  }

  /** The installation members the SDK documents, without anything else the wire carries. */
  private installation(wire: GitHubInstallation): GitHubInstallation {
    return {
      installationId: wire.installationId,
      account: wire.account,
      accountType: wire.accountType,
      repositorySelection: wire.repositorySelection,
      projectIds: wire.projectIds,
    };
  }

  /** The connection members the SDK documents, without anything else the wire carries. */
  private connection(wire: GitHubConnection): GitHubConnection {
    return {
      state: wire.state,
      repository: { fullName: wire.repository.fullName, url: wire.repository.url, private: wire.repository.private },
      branch: wire.branch,
      lastSync: wire.lastSync === null
        ? null
        : { changeId: wire.lastSync.changeId, title: wire.lastSync.title, direction: wire.lastSync.direction, at: wire.lastSync.at },
      conflict: wire.conflict === null ? null : { pullRequestUrl: wire.conflict.pullRequestUrl },
      installationId: wire.installationId,
    };
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      throw toGitHubFailure(error);
    }
  }
}

/** The error a failed GitHub request rejects with: see {@link HttpGitHubRepository}. */
export function toGitHubFailure(error: unknown): unknown {
  if (isMissingDeployStatusRoute(error)) {
    return new WaldeConfigurationError(GITHUB_UNSUPPORTED_MESSAGE);
  }
  const details = (error as { details?: { statusCode?: unknown; response?: unknown } } | null)?.details;
  const text = errorText(details?.response);
  const match = text === undefined ? null : CODE_PATTERN.exec(text);
  if (match === null || text === undefined) {
    return error;
  }
  const reason = match[1] ?? '';
  if (!isWaldeGithubErrorReason(reason)) {
    return error;
  }
  const statusCode = typeof details?.statusCode === 'number' ? details.statusCode : undefined;
  const sentence = (match[2] ?? '').trim();
  return new WaldeGithubError(reason, sentence === '' ? text : sentence, { statusCode, code: `github/${reason}` });
}

function errorText(response: unknown): string | undefined {
  const value = (response as { metadata?: { error?: unknown } } | null | undefined)?.metadata?.error;
  return typeof value === 'string' ? value : undefined;
}
