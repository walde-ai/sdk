import { err, Future, ok, type Result } from '@/std';

import type { AccessLine, Member, MemberAccess } from '@/sdk/domain/entities/member';
import { type AccountPermission, type ProjectPermission, type ProjectRole, withoutPermissions } from '@/sdk/domain/entities/member-permissions';
import { WaldeUsageError, type WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import { ChangeMemberAccess, findMember, stated } from '@/sdk/domain/interactors/member/change-member-access';
import type { MembersRepository, StatedAccess, StatedAccessLine } from '@/sdk/domain/ports/out/members-repository';

export interface MemberFutureParams {
  readonly membersRepo: MembersRepository;
  readonly email: string;
}

function refuse(name: string, next: string): never {
  throw new WaldeUsageError(`${name} is a navigation future and cannot be resolved directly. Call ${next}.`);
}

/** One request on the members of the account, run by `resolve()`. A refusal resolves to `err(WaldeMemberError)`. */
export class MemberOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

function changing({ membersRepo, email }: MemberFutureParams, change: (access: MemberAccess) => Partial<StatedAccess>): MemberOperationFuture<Member> {
  return new MemberOperationFuture(() => new ChangeMemberAccess(membersRepo).execute({ email, change }));
}

/** Changes the line of one project, or the one for every project. Each change answers the member as they are then. */
abstract class MemberLineFuture extends Future<never, never> {
  constructor(protected readonly params: MemberFutureParams) {
    super({ parent: undefined as never });
  }

  protected abstract lineIn(access: MemberAccess): AccessLine;
  protected abstract withLine(access: MemberAccess, line: StatedAccessLine): Partial<StatedAccess>;

  /** Gives a role. `none` takes away everything. */
  setRole(role: ProjectRole | 'none'): MemberOperationFuture<Member> {
    return changing(this.params, (access) => this.withLine(access, { role }));
  }

  /** Gives exactly these permissions, and what they need. */
  setPermissions(permissions: readonly ProjectPermission[]): MemberOperationFuture<Member> {
    return changing(this.params, (access) => this.withLine(access, { permissions }));
  }

  /** Adds permissions, and what they need. A role becomes a list of permissions with it. */
  allow(permissions: readonly ProjectPermission[]): MemberOperationFuture<Member> {
    return changing(this.params, (access) => this.withLine(access, { permissions: [...this.lineIn(access).permissions, ...permissions] }));
  }

  /** Takes permissions away, and what needs them. A role becomes a list of permissions with it. */
  deny(permissions: readonly ProjectPermission[]): MemberOperationFuture<Member> {
    return changing(this.params, (access) => this.withLine(access, { permissions: withoutPermissions({ held: this.lineIn(access).permissions, taken: permissions }) }));
  }
}

/** `member({ email }).everyProject()`: what a member may do on each project without a line of its own. */
export class MemberEveryProjectFuture extends MemberLineFuture {
  protected lineIn({ everyProject }: MemberAccess): AccessLine {
    return everyProject;
  }

  protected withLine(_access: MemberAccess, everyProject: StatedAccessLine): Partial<StatedAccess> {
    return { everyProject };
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('MemberEveryProjectFuture', '.setRole(role)');
  }
}

/**
 * `member({ email }).project({ id })`: what a member may do on one project. A
 * change starts from the line for every project where this one has none.
 */
export class MemberProjectFuture extends MemberLineFuture {
  constructor(params: MemberFutureParams, private readonly projectId: string) {
    super(params);
  }

  protected lineIn({ everyProject, projects }: MemberAccess): AccessLine {
    return projects[this.projectId] ?? everyProject;
  }

  protected withLine({ projects }: MemberAccess, line: StatedAccessLine): Partial<StatedAccess> {
    return { projects: { ...this.otherLines(projects), [this.projectId]: line } };
  }

  /** Removes the line, so that the one for every project counts here too. */
  unset(): MemberOperationFuture<Member> {
    return changing(this.params, ({ projects }) => ({ projects: this.otherLines(projects) }));
  }

  private otherLines(projects: MemberAccess['projects']): StatedAccess['projects'] {
    return Object.fromEntries(Object.entries(projects).flatMap(([id, line]) => (id === this.projectId ? [] : [[id, stated(line)]])));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('MemberProjectFuture', '.setRole(role)');
  }
}

/** `member({ email }).account()`: the permissions of a member on the account. */
export class MemberAccountFuture extends Future<never, never> {
  constructor(private readonly params: MemberFutureParams) {
    super({ parent: undefined as never });
  }

  /** Gives exactly these permissions, and what they need. */
  setPermissions(permissions: readonly AccountPermission[]): MemberOperationFuture<Member> {
    return changing(this.params, () => ({ account: permissions }));
  }

  /** Adds permissions, and what they need. */
  allow(permissions: readonly AccountPermission[]): MemberOperationFuture<Member> {
    return changing(this.params, ({ account }) => ({ account: [...account, ...permissions] }));
  }

  /** Takes permissions away, and what needs them. */
  deny(permissions: readonly AccountPermission[]): MemberOperationFuture<Member> {
    return changing(this.params, ({ account }) => ({ account: withoutPermissions({ held: account, taken: permissions }) }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('MemberAccountFuture', '.setPermissions(permissions)');
  }
}

/** `admin.member({ email })`: one person of the account. Never mediated. */
export class MemberFuture extends Future<Member, never> {
  constructor(private readonly params: MemberFutureParams) {
    super({ parent: undefined as never });
  }

  project({ id }: { readonly id: string }): MemberProjectFuture {
    return new MemberProjectFuture(this.params, id);
  }

  everyProject(): MemberEveryProjectFuture {
    return new MemberEveryProjectFuture(this.params);
  }

  account(): MemberAccountFuture {
    return new MemberAccountFuture(this.params);
  }

  /**
   * Replaces the whole access with one request, for a form that shows all of
   * it. `revision` is the one of the member that the form shows: the platform
   * refuses the change when somebody else was faster.
   */
  setAccess({ access, revision }: { readonly access: StatedAccess; readonly revision: number }): MemberOperationFuture<Member> {
    return new MemberOperationFuture(() => this.params.membersRepo.setAccess({ email: this.params.email, access, revision }));
  }

  /** Emails a new temporary password to somebody who has not signed in yet. The one before it stops working. */
  resendInvite(): MemberOperationFuture<Member> {
    return new MemberOperationFuture(() => this.params.membersRepo.resendInvite(this.params.email));
  }

  /** Removes the person from the account, ends their sessions, and deletes what they sign in with. */
  remove(): MemberOperationFuture<void> {
    return new MemberOperationFuture(() => this.params.membersRepo.remove(this.params.email));
  }

  /** Reads the member. */
  async resolve(): Promise<Result<Member, WaldeError>> {
    return await new MemberOperationFuture(() => findMember({ members: this.params.membersRepo, email: this.params.email })).resolve();
  }
}
