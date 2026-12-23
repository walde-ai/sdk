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

/**
 * The GitHub integration routes (spec issues/2026-12-18-github-integration,
 * spec-02). A refusal rejects with `WaldeGithubError`; a platform without the
 * routes rejects with `WaldeConfigurationError`.
 */
export interface GitHubIntegrationRepository {
  /** `GET /v1/github/install-url?returnTo=`: GitHub's install page for the environment's App. */
  getInstallUrl(input: { returnTo: string }): Promise<string>;
  /** `GET /v1/github/authorize-url?returnTo=`: GitHub's authorize page for the environment's App. */
  getAuthorizeUrl(input: { returnTo: string }): Promise<string>;
  /** `POST /v1/github/authorizations`: proves and links what GitHub's return carried. */
  completeAuthorization(input: GitHubAuthorizationInput): Promise<GitHubAuthorizationCompletion>;
  /** `GET /v1/github/authorization`: the caller's live authorization, or `null`. */
  getAuthorization(): Promise<GitHubAuthorization | null>;
  /** `GET /v1/github/installations`: the tenant's installations. */
  listInstallations(): Promise<GitHubInstallation[]>;
  /** `GET /v1/github/installations/{installationId}/repositories?query=`: at most 100. */
  listRepositories(input: { installationId: string; query: string }): Promise<GitHubRepositorySummary[]>;
  /** `GET /v1/projects/{id}/github`: the project's connection, or `null`. */
  getConnection(input: { projectId: string }): Promise<GitHubConnection | null>;
  /** `PUT /v1/projects/{id}/github`: connects the project; answers the connection syncing. */
  connect(input: { projectId: string; connect: GitHubConnectInput }): Promise<GitHubConnection>;
  /** `POST /v1/projects/{id}/github/syncs`: starts a sync or a replace. */
  startSync(input: { projectId: string; mode: GitHubSyncMode }): Promise<GitHubConnection>;
  /** `DELETE /v1/projects/{id}/github`: disconnects the project, touching nothing on GitHub. */
  disconnect(input: { projectId: string }): Promise<void>;
}
