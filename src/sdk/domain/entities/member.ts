import type { AccountPermission, ProjectPermission, ProjectRole } from './member-permissions';

/** What somebody may do on a project. */
export interface AccessLine {
  /** `none` for no permission, and `custom` for a list that somebody chose. */
  readonly role: ProjectRole | 'none' | 'custom';
  /** Always complete. A name that this version does not know is one that a newer platform added. */
  readonly permissions: readonly string[];
}

/** What somebody may do in an account. */
export interface MemberAccess {
  /** For each project without a line of its own, also one created later. */
  readonly everyProject: AccessLine;
  /** By project id. A line replaces the one for every project. */
  readonly projects: Readonly<Record<string, AccessLine>>;
  /** The permissions on the account. */
  readonly account: readonly string[];
}

/** A person of the account. */
export interface Member {
  /** The address that they were invited under. */
  readonly email: string;
  /** The empty text as long as the person has none, as `lastName`. */
  readonly firstName: string;
  readonly lastName: string;
  /** `invited` until they have signed in for the first time. */
  readonly state: 'active' | 'invited';
  /** One member owns the account. Their access holds every permission. */
  readonly owner: boolean;
  /** Goes up with every change of the access. */
  readonly revision: number;
  readonly access: MemberAccess;
}

export interface InvitedMember extends Member {
  /** The person was invited before and has not signed in yet. They got a new password, and their access stays as it was. */
  readonly alreadyInvited: boolean;
}

/** A role by name, which gains what a release adds to it, or a list of permissions, which never does. */
export type AccessLineInput =
  | { readonly role: ProjectRole | 'none'; readonly permissions?: never }
  | { readonly permissions: readonly ProjectPermission[]; readonly role?: never };

/** The whole access that somebody is to have. A part that is missing gives nothing. */
export interface MemberAccessInput {
  readonly everyProject?: AccessLineInput;
  readonly projects?: Readonly<Record<string, AccessLineInput>>;
  readonly account?: readonly AccountPermission[];
}

export interface MemberInvitation {
  readonly email: string;
  readonly access: MemberAccessInput;
}
