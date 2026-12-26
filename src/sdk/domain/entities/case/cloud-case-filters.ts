import { WaldeUsageError } from '@/sdk/domain/errors';
import type { CloudCaseListParams } from '@/sdk/domain/ports/in/cloud-case-operations';
import type { CaseEventsParams, CaseListParams } from './case-operations';
import { caseUserOf, type CloudCaseUser } from './signed-in-case-user';
import type { CaseUser } from './walde-case';

type Requester = CloudCaseUser | { readonly external: string };

/** Where a page starts and how long it is. Without them, the platform answers the first page. */
const PAGE_MEMBERS: readonly string[] = ['limit', 'cursor', 'order'];

/** The filters of a list as the platform takes them. */
export function caseListMembersOf(params: CloudCaseListParams): CaseListParams {
  const { assignee, requester, tags, ...others } = params;
  refuseMissingValues(params, '');
  refuseMissingValues(tags ?? {}, 'tags.');
  return {
    ...others,
    ...(tags !== undefined && { tags }),
    ...(assignee !== undefined && { assignee: caseUserOf(assignee, 'assignee') }),
    ...(requester !== undefined && { requester: caseRequesterOf(requester) }),
  };
}

export function caseEventsMembersOf(params: CaseEventsParams): CaseEventsParams {
  refuseMissingValues(params, '');
  return params;
}

export function caseRequesterOf(requester: Requester): CaseUser | { readonly external: string } {
  return typeof requester === 'object' && requester !== null && 'external' in requester ? requester : caseUserOf(requester, 'requester');
}

/** JSON leaves out a member that is undefined, so the platform would not know that somebody meant to filter. */
function refuseMissingValues(filters: object, prefix: string): void {
  for (const [name, value] of Object.entries(filters)) {
    if (value === undefined && !PAGE_MEMBERS.includes(name)) {
      throw new WaldeUsageError(`The filter "${prefix}${name}" is undefined, so the answer would hold more than you asked for. Give it a value, or leave it out.`, { filter: `${prefix}${name}` });
    }
  }
}
