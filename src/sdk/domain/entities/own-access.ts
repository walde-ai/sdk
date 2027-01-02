import type { MemberAccess } from './member';
import type { AccountPermission, ProjectPermission } from './member-permissions';

/** What the signed-in person may do in their account. */
export class OwnAccess {
  /** The owner may do everything. */
  readonly owner: boolean;
  readonly access: MemberAccess;
  /**
   * Whether the platform goes by every permission that members have. When it is
   * false, it goes only by those for members (`member:*`) and saves the others.
   * False too for a platform that does not say it.
   */
  readonly allPermissionsApply: boolean;

  constructor({ owner, access, allPermissionsApply = false }: { readonly owner: boolean; readonly access: MemberAccess; readonly allPermissionsApply?: boolean }) {
    this.owner = owner;
    this.access = access;
    this.allPermissionsApply = allPermissionsApply;
  }

  /** Whether they hold a permission on the account. */
  can(permission: AccountPermission): boolean {
    return this.owner || this.access.account.includes(permission);
  }

  /** What they may do on one project, by its own line or by the one for every project. */
  project(id: string): { can(permission: ProjectPermission): boolean } {
    const { owner, access } = this;
    const line = Object.hasOwn(access.projects, id) ? access.projects[id]! : access.everyProject;
    return { can: (permission) => owner || line.permissions.includes(permission) };
  }
}
