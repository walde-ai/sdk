import type {
  GitHubAuthorizationInput,
  GitHubConnectInput,
  GitHubRepositoryChoice,
  GitHubSetupAction,
} from '@/sdk/domain/entities/github';
import { WaldeValidationError } from '@/sdk/domain/errors';

const SETUP_ACTIONS: readonly GitHubSetupAction[] = ['install', 'request', 'update'];
const FULL_NAME_PATTERN = /^[^/\s]+\/[^/\s]+$/;

/**
 * The chain-time checks of the GitHub futures. They check the shape of a
 * parameter only; the platform's rules (a valid branch, a valid repository
 * name, a live state) answer as `WaldeGithubError` when the chain resolves.
 */

/** A non-empty string, else `WaldeValidationError`. */
export function requireGitHubText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new WaldeValidationError(`${field} is required.`, { [field]: value });
  }
  return value;
}

/** `cli`, or a hub path starting with one `/`, else `WaldeValidationError`. */
export function validateReturnTo(returnTo: unknown): string {
  if (typeof returnTo !== 'string' || !(returnTo === 'cli' || /^\/(?!\/)/.test(returnTo))) {
    throw new WaldeValidationError('returnTo must be "cli" or a path starting with one "/".', { returnTo });
  }
  return returnTo;
}

/** A repository search: any string, the empty one listing every repository. */
export function validateRepositoryQuery(query: unknown): string {
  if (typeof query !== 'string') {
    throw new WaldeValidationError('query must be a string; pass "" to list every repository.', { query });
  }
  return query;
}

/** What GitHub's return carried, else `WaldeValidationError`. */
export function validateAuthorizationInput(input: GitHubAuthorizationInput): GitHubAuthorizationInput {
  const installationId = input?.installationId;
  if (installationId !== null && (typeof installationId !== 'string' || installationId.length === 0)) {
    throw new WaldeValidationError('installationId must be a non-empty string or null.', { installationId });
  }
  const setupAction = input.setupAction;
  if (setupAction !== null && !(SETUP_ACTIONS as readonly unknown[]).includes(setupAction)) {
    throw new WaldeValidationError(`setupAction must be one of ${SETUP_ACTIONS.join(', ')}, or null.`, { setupAction });
  }
  return {
    code: requireGitHubText(input.code, 'code'),
    state: requireGitHubText(input.state, 'state'),
    installationId,
    setupAction,
  };
}

/** A connect's parameters, else `WaldeValidationError`. */
export function validateConnectInput(input: GitHubConnectInput): GitHubConnectInput {
  return {
    installationId: requireGitHubText(input?.installationId, 'installationId'),
    repository: validateRepositoryChoice(input.repository),
    branch: requireGitHubText(input.branch, 'branch'),
  };
}

function validateRepositoryChoice(choice: unknown): GitHubRepositoryChoice {
  const value = choice as { create?: unknown; existing?: unknown } | null | undefined;
  const hasCreate = value !== null && typeof value === 'object' && 'create' in value;
  const hasExisting = value !== null && typeof value === 'object' && 'existing' in value;
  if (hasCreate === hasExisting) {
    throw new WaldeValidationError('repository must be { create: { name, private } } or { existing: "owner/name" }.', { repository: choice });
  }
  if (hasExisting) {
    const existing = value?.existing;
    if (typeof existing !== 'string' || !FULL_NAME_PATTERN.test(existing)) {
      throw new WaldeValidationError('repository.existing must be "owner/name".', { existing });
    }
    return { existing };
  }
  const create = value?.create as { name?: unknown; private?: unknown } | null | undefined;
  if (create === null || typeof create !== 'object') {
    throw new WaldeValidationError('repository.create must be { name, private }.', { create });
  }
  if (typeof create.private !== 'boolean') {
    throw new WaldeValidationError('repository.create.private must be a boolean.', { private: create.private });
  }
  return { create: { name: requireGitHubText(create.name, 'repository.create.name'), private: create.private } };
}
