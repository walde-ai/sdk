import { WaldeUsageError } from '@/sdk/domain/errors';
import { isCaseUser } from './case-user';
import type { CaseUser } from './walde-case';

/** A signed-in user of one of the site's pools: what `this.user()` answers has these two members. */
export interface SignedInCaseUser {
  readonly id: string;
  /** The name of the pool. */
  readonly pool: string;
}

/** A person as cloud code names one. */
export type CloudCaseUser = CaseUser | SignedInCaseUser;

/** Somebody a change can be made for: a user of a pool, who signs in to the site. */
export type CasePoolUser = Extract<CaseUser, { readonly scope: 'pool' }> | SignedInCaseUser;

function isSignedIn(user: object): user is SignedInCaseUser {
  return 'id' in user && 'pool' in user && !('scope' in user);
}

/**
 * The person as the platform knows them. The push does not check the types
 * of a project, so a value that names nobody, such as an optional
 * `this.user()`, is refused here before any request.
 */
export function caseUserOf(user: CloudCaseUser, member: string): CaseUser {
  const given: unknown = user;
  if (typeof given === 'object' && given !== null) {
    const named: unknown = isSignedIn(given) ? { scope: 'pool', pool: given.pool, userId: given.id } : given;
    if (isCaseUser(named)) {
      return named.scope === 'walde'
        ? { scope: named.scope, userId: named.userId }
        : { scope: named.scope, pool: named.pool, userId: named.userId };
    }
  }
  throw new WaldeUsageError(`"${member}" must be a user, such as this.user() or { scope, userId }. An optional this.user() has the user in its value.`);
}

/** The member of a change that names the person it is made for, or none. */
export function onBehalfOfMember(user: CasePoolUser | undefined): { readonly onBehalfOf?: CaseUser } {
  return user === undefined ? {} : { onBehalfOf: caseUserOf(user, 'onBehalfOf') };
}
