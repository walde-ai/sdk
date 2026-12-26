import { isCaseUser } from './case-user';

/** The longest text that names the requester of a case, in UTF-16 code units. */
const MAX_REQUESTER_CHARS = 500;

/**
 * Why the platform refuses a value of the state as the requester of a case,
 * or null when it takes it. An absent value and a blank text name nobody.
 * The rule is a copy of `requesterProblemOf` of `packages/workflows`, which a
 * test of that package holds it to.
 */
export function requesterProblem(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'string') {
    return value.trim().length > MAX_REQUESTER_CHARS ? `must have at most ${MAX_REQUESTER_CHARS} characters` : null;
  }
  return isCaseUser(value) ? null : 'must be a Walde user or a user of a pool, with an id';
}
