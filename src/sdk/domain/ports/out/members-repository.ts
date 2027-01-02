import type { InvitedMember, Member, MemberInvitation } from '@/sdk/domain/entities/member';

/** A line as a request states it. The names are plain texts, because an access that was read can hold some that this version does not know. */
export type StatedAccessLine = { readonly role: string } | { readonly permissions: readonly string[] };

/** A whole access as a request states it. */
export interface StatedAccess {
  readonly everyProject: StatedAccessLine;
  readonly projects: Readonly<Record<string, StatedAccessLine>>;
  readonly account: readonly string[];
}

/** Port for the people of the caller's account. */
export interface MembersRepository {
  /** The owner first, and then the members by their address. */
  list(): Promise<readonly Member[]>;
  invite(invitation: MemberInvitation): Promise<InvitedMember>;
  resendInvite(email: string): Promise<Member>;
  /** Replaces the whole access. `revision` is the one of the access that was read. */
  setAccess(params: { readonly email: string; readonly access: StatedAccess; readonly revision: number }): Promise<Member>;
  remove(email: string): Promise<void>;
}
