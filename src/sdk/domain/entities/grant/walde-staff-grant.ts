import { WaldeGrant } from './walde-grant';
import type { WaldeGrantKind } from './grant-kinds';

/** The grant kind string for the staff of Walde. The platform has the same names (`packages/api/src/domain/entities/staff-notifications/staff-notification-grant.ts`). */
export const WALDE_STAFF_GRANT_KIND_NAME = 'walde-staff' as const;

/** The name of the one resource of the kind: Walde decides who of its staff is told. */
export const WALDE_STAFF_GRANT_RESOURCE_NAME = 'default' as const;

export type WaldeStaffCapability = 'notify';

export const WALDE_STAFF_CAPABILITIES: readonly WaldeStaffCapability[] = Object.freeze(['notify']);

/** A frozen grant to turn to the staff of Walde, built through `WaldeStaff.grant()`. */
export class WaldeStaffGrant<TCapability extends WaldeStaffCapability> extends WaldeGrant<typeof WALDE_STAFF_GRANT_KIND_NAME, typeof WaldeStaff, TCapability> {
  constructor(capabilities: readonly TCapability[]) {
    super(WALDE_STAFF_GRANT_KIND_NAME, WaldeStaff, [...new Set(capabilities)]);
    Object.freeze(this);
  }

  /** Notifies the staff of Walde. */
  notify(): WaldeStaffGrant<TCapability | 'notify'> {
    return new WaldeStaffGrant<TCapability | 'notify'>([...this.capabilities, 'notify']);
  }
}

/**
 * The people who run Walde, as a resource that a task declares access to in
 * its `permissions`. They are not the staff of the business: a task reaches
 * those through its own users, `NotificationTarget.Admin` or a workflow.
 */
export abstract class WaldeStaff {
  static grant(): WaldeStaffGrant<never> {
    return new WaldeStaffGrant<never>([]);
  }
}

/** Registry entry for the `walde-staff` grant kind. */
export const WALDE_STAFF_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: WALDE_STAFF_GRANT_KIND_NAME,
  capabilities: WALDE_STAFF_CAPABILITIES,
  isResource: (value: unknown): boolean => value === WaldeStaff,
  resourceName: (): string => WALDE_STAFF_GRANT_RESOURCE_NAME,
  noun: "Walde's staff",
});
