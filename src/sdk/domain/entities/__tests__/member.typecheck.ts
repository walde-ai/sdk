import type { MemberAccessInput } from '@/sdk/domain/entities/member';
import type { AccountPermission, ProjectPermission } from '@/sdk/domain/entities/member-permissions';
import type { OwnAccess } from '@/sdk/domain/entities/own-access';
import type { MemberFuture } from '@/sdk/infra/futures/member-future';

/** The names of permissions and roles are checked when a program is compiled. */
export const granted: MemberAccessInput = {
  everyProject: { role: 'none' },
  projects: { 'p-1': { role: 'viewer' }, 'p-2': { permissions: ['post:read'] } },
  account: ['usage:read'],
};

// @ts-expect-error a line has a role or permissions, never both
export const both: MemberAccessInput = { everyProject: { role: 'viewer', permissions: ['post:read'] } };
// @ts-expect-error `custom` is what a list is read as, and no role that anybody can give
export const custom: MemberAccessInput = { everyProject: { role: 'custom' } };
// @ts-expect-error a permission that does not exist
export const unknown: ProjectPermission = 'post:write';
// @ts-expect-error a permission on a project is none on the account
export const elsewhere: AccountPermission = 'post:read';

export function questions(mine: OwnAccess, tom: MemberFuture): void {
  mine.can('usage:read');
  mine.project('p-1').can('post:update');
  // @ts-expect-error a permission on a project needs the project
  mine.can('post:update');
  tom.project({ id: 'p-1' }).allow(['store:read', 'file:read']);
  // @ts-expect-error a permission on the account is given there
  tom.project({ id: 'p-1' }).allow(['usage:read']);
}
