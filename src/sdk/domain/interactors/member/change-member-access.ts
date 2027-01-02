import type { AccessLine, Member, MemberAccess } from '@/sdk/domain/entities/member';
import { WaldeMemberError } from '@/sdk/domain/errors';
import type { MembersRepository, StatedAccess, StatedAccessLine } from '@/sdk/domain/ports/out/members-repository';

/** The member with this address, whatever its capital letters are. */
export async function findMember({ members, email }: { readonly members: MembersRepository; readonly email: string }): Promise<Member> {
  const address = email.trim().toLowerCase();
  const found = (await members.list()).find((member) => member.email.toLowerCase() === address);
  if (found === undefined) throw new WaldeMemberError('not-found', `Nobody in this account has the email ${email}.`);
  return found;
}

export interface ChangeMemberAccessInput {
  readonly email: string;
  /** The parts that change. The others stay as they are. */
  readonly change: (access: MemberAccess) => Partial<StatedAccess>;
}

/**
 * Changes one part of what a member may do. The platform takes a whole access
 * only, so this reads the one that the member has and writes it with the
 * change. The platform refuses it when somebody else was faster.
 */
export class ChangeMemberAccess {
  constructor(private readonly members: MembersRepository) {}

  /** @throws WaldeMemberError when nobody has the address, or when the platform refuses the change */
  async execute({ email, change }: ChangeMemberAccessInput): Promise<Member> {
    const member = await findMember({ members: this.members, email });
    const { everyProject, projects, account } = member.access;
    const unchanged: StatedAccess = {
      everyProject: stated(everyProject),
      projects: Object.fromEntries(Object.entries(projects).map(([id, line]) => [id, stated(line)])),
      account,
    };
    return await this.members.setAccess({ email: member.email, access: { ...unchanged, ...change(member.access) }, revision: member.revision });
  }
}

/** A line keeps its role, so that it gains what a release adds to it. */
export function stated({ role, permissions }: AccessLine): StatedAccessLine {
  return role === 'custom' ? { permissions } : { role };
}
