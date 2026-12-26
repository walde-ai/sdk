import type { SignedInCaseUser } from '@/sdk/domain/entities/case/signed-in-case-user';
import type { CaseRequester, WaldeCase } from '@/sdk/domain/entities/case/walde-case';

/** Who a case is for, as cloud code reads it. */
export type WaldeCloudCaseRequester = CaseRequester & {
  /**
   * Whether the case is for this signed-in user: the same user of the same
   * pool. It is false for somebody known by an address only, even when the
   * user has the same email address.
   */
  is(user: SignedInCaseUser): boolean;
};

/** A case as `this.cloud()` answers it. */
export interface WaldeCloudCase extends Omit<WaldeCase, 'requester'> {
  readonly requester: WaldeCloudCaseRequester;
}

export function toWaldeCloudCase(item: WaldeCase): WaldeCloudCase {
  const { requester } = item;
  const is = ({ id, pool }: SignedInCaseUser): boolean => (
    requester.kind === 'user' && requester.user.scope === 'pool' && requester.user.pool === pool && requester.user.userId === id
  );
  return { ...item, requester: { ...requester, is } };
}
