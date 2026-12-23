/**
 * The GitHub integration (spec issues/2026-12-18-github-integration,
 * spec-02): the installations of the environment's GitHub App the tenant
 * holds, the caller's GitHub authorization, the repositories an
 * installation reaches, and the connection of a project to one branch of a
 * GitHub repository.
 */

/** Whether an installation sits on a personal account or on an organization. */
export type GitHubAccountType = 'user' | 'organization';

/** Whether an installation reaches every repository of its account or a chosen few. */
export type GitHubRepositorySelection = 'all' | 'selected';

/** An installation of the environment's GitHub App linked to the tenant. */
export interface GitHubInstallation {
  readonly installationId: string;
  /** The login of the account the App is installed on. */
  readonly account: string;
  readonly accountType: GitHubAccountType;
  readonly repositorySelection: GitHubRepositorySelection;
  /** The tenant's projects connected through this installation; empty when none is. */
  readonly projectIds: readonly string[];
}

/** The `setup_action` GitHub appends to its return, when it appends one. */
export type GitHubSetupAction = 'install' | 'request' | 'update';

/**
 * What GitHub's return to `/github/callback` carried. `installationId` and
 * `setupAction` are `null` when GitHub sent none (an authorization alone).
 */
export interface GitHubAuthorizationInput {
  readonly code: string;
  readonly state: string;
  readonly installationId: string | null;
  readonly setupAction: GitHubSetupAction | null;
}

/** What completing GitHub's return answers. */
export interface GitHubAuthorizationCompletion {
  /** The `returnTo` the install or authorize URL was issued for: a hub path starting with `/`, or `cli`. */
  readonly returnTo: string;
  /** The installation GitHub's return proved and linked; `null` when it carried none or only a request. */
  readonly installation: GitHubInstallation | null;
  /** The organization an install request waits on, when GitHub's return names it; usually `null`. */
  readonly requestedAccount: string | null;
  /** `true` when GitHub's return was an install request waiting for an owner of the organization. */
  readonly requested: boolean;
}

/** The caller's live GitHub authorization. */
export interface GitHubAuthorization {
  readonly login: string;
  /** ISO 8601 instant the authorization expires at. */
  readonly expiresAt: string;
}

/** A repository an installation reaches. */
export interface GitHubRepositorySummary {
  /** `owner/name`. */
  readonly fullName: string;
  readonly private: boolean;
  readonly defaultBranch: string;
}

/** What a connection's page shows: `syncing` while a sync runs. */
export type GitHubConnectionState = 'syncing' | 'synced' | 'conflict' | 'no-access' | 'failed';

/** Which way the last sync moved code; `none` when both sides were equal. */
export type GitHubSyncDirection = 'to-github' | 'from-github' | 'both' | 'none';

/** The last completed sync. */
export interface GitHubLastSync {
  /** The synced head's commit id. */
  readonly changeId: string;
  /** The first line of the synced head's message. */
  readonly title: string;
  readonly direction: GitHubSyncDirection;
  /** ISO 8601 instant of the sync. */
  readonly at: string;
}

/** The repository a connection mirrors to. */
export interface GitHubConnectedRepository {
  /** `owner/name`, updated on rename. */
  readonly fullName: string;
  readonly url: string;
  readonly private: boolean;
}

/** A project's connection to one branch of a GitHub repository. */
export interface GitHubConnection {
  readonly state: GitHubConnectionState;
  readonly repository: GitHubConnectedRepository;
  readonly branch: string;
  /** `null` before the first sync. */
  readonly lastSync: GitHubLastSync | null;
  /** The pull request that resolves a conflict, while the state is `conflict`; else `null`. */
  readonly conflict: { readonly pullRequestUrl: string } | null;
  /** The installation that reaches the repository. */
  readonly installationId: string;
}

/** The repository a connect creates or reuses. */
export type GitHubRepositoryChoice =
  | { readonly create: { readonly name: string; readonly private: boolean } }
  | { readonly existing: string };

/** What `project({ id }).github().connect(input)` sends. */
export interface GitHubConnectInput {
  readonly installationId: string;
  readonly repository: GitHubRepositoryChoice;
  /** The branch Walde keeps in sync with the project's `main`. */
  readonly branch: string;
}

/** `sync` merges both sides; `replace` force-pushes Walde's `main` to the branch. */
export type GitHubSyncMode = 'sync' | 'replace';
