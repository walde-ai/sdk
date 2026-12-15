import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type {
  CloudApiAuthBranch,
  CloudApiAuthRule,
} from '@/sdk/domain/entities/cloud-api-auth-rule';

export type AuthorizeApiCallerOutcome =
  | { readonly allowed: true; readonly matchedBranchIndex: number }
  | { readonly allowed: false; readonly reason: string };

function matchesUserIdentifier(
  user: WaldeUser<string>,
  identifier: string,
): boolean {
  if (identifier === user.id) {
    return true;
  }
  if (identifier === user.username) {
    return true;
  }
  if (user.emailVerified && identifier.toLowerCase() === user.email.toLowerCase()) {
    return true;
  }
  return false;
}

function matchesBranch(user: WaldeUser<string>, branch: CloudApiAuthBranch): boolean {
  if (branch.pool !== user.pool) {
    return false;
  }
  if (branch.rule === 'signed-in') {
    return true;
  }
  if (branch.rule === 'groups-any') {
    const userGroups: readonly string[] = user.groups;
    return branch.values.some((group) => userGroups.includes(group));
  }
  if (branch.rule === 'groups-all') {
    const userGroups: readonly string[] = user.groups;
    return branch.values.every((group) => userGroups.includes(group));
  }
  if (branch.rule === 'users') {
    return branch.values.some((identifier) => matchesUserIdentifier(user, identifier));
  }
  throw new Error(`Unexpected Cloud API auth branch rule: ${String(branch.rule)}`);
}

/**
 * Pure authorization check evaluating a normalized `CloudApiAuthRule` against
 * a verified caller. Evaluates branches in declaration order and admits on the
 * first matching branch; a branch targeting another pool never admits.
 */
export function authorizeApiCaller(params: {
  readonly rule: CloudApiAuthRule;
  readonly user: WaldeUser<string>;
}): AuthorizeApiCallerOutcome {
  const { rule, user } = params;
  for (let i = 0; i < rule.branches.length; i += 1) {
    if (matchesBranch(user, rule.branches[i])) {
      return { allowed: true, matchedBranchIndex: i };
    }
  }
  return {
    allowed: false,
    reason: `forbidden:no-branch-matched:${user.pool}`,
  };
}
