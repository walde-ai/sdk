import type { InvitedMember, Member, MemberInvitation } from '@/sdk/domain/entities/member';
import { isWaldeMemberErrorReason, WaldeConfigurationError, WaldeMemberError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { MembersRepository, StatedAccess } from '@/sdk/domain/ports/out/members-repository';

import { readIntegrationRefusal } from './integration-refusal';
import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a call on a platform without the routes. */
export const MEMBERS_UNSUPPORTED_MESSAGE = 'This platform version has no permissions of members.';

const MEMBERS_PATH = '/v1/people/members';

/**
 * {@link MembersRepository} over the Walde API. A refusal with a known
 * `member/<reason>` becomes a `WaldeMemberError`, a platform without the routes
 * a `WaldeConfigurationError`, and every other failure stays as it is.
 */
export class HttpMembersRepository implements MembersRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async list(): Promise<readonly Member[]> {
    const { members } = await this.call(() => this.backend.get<{ members: readonly Member[] }>(MEMBERS_PATH));
    return members;
  }

  async invite({ email, access }: MemberInvitation): Promise<InvitedMember> {
    const { member, alreadyInvited } = await this.operate<{ member: Member; alreadyInvited: boolean }>('invite', { email, access });
    return { ...member, alreadyInvited };
  }

  async resendInvite(email: string): Promise<Member> {
    return (await this.operate<{ member: Member }>('resendInvite', { email })).member;
  }

  async setAccess({ email, access, revision }: { readonly email: string; readonly access: StatedAccess; readonly revision: number }): Promise<Member> {
    return (await this.operate<{ member: Member }>('setAccess', { email, access, revision })).member;
  }

  async remove(email: string): Promise<void> {
    await this.operate('remove', { email });
  }

  private async operate<T>(op: string, data: Record<string, unknown>): Promise<T> {
    return await this.call(() => this.backend.post<T>(`${MEMBERS_PATH}/operations`, { op, data }));
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) throw new WaldeConfigurationError(MEMBERS_UNSUPPORTED_MESSAGE);
      const refusal = readIntegrationRefusal(error, 'member');
      if (refusal === null || !isWaldeMemberErrorReason(refusal.reason)) throw error;
      throw new WaldeMemberError(refusal.reason, refusal.message, { ...refusal.details });
    }
  }
}
