import { Future, type Result } from '@/std';

import type { InvitedMember, Member, MemberInvitation } from '@/sdk/domain/entities/member';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { MembersRepository } from '@/sdk/domain/ports/out/members-repository';

import { MemberOperationFuture } from './member-future';

/** `admin.members()`: the people of the account. Never mediated. */
export class MembersFuture extends Future<never, never> {
  constructor(private readonly params: { readonly membersRepo: MembersRepository }) {
    super({ parent: undefined as never });
  }

  /** The owner first, and then the members by their address (`GET /v1/people/members`). */
  list(): MemberOperationFuture<readonly Member[]> {
    return new MemberOperationFuture(() => this.params.membersRepo.list());
  }

  /**
   * Creates what a person signs in with and emails them a temporary password.
   * Somebody who was invited before and has not signed in yet gets a new
   * password and keeps the access that they have; `alreadyInvited` says so.
   */
  invite(invitation: MemberInvitation): MemberOperationFuture<InvitedMember> {
    return new MemberOperationFuture(() => this.params.membersRepo.invite(invitation));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('MembersFuture is a navigation future and cannot be resolved directly. Call .list().');
  }
}
