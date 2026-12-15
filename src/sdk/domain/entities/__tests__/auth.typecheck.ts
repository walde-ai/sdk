/**
 * Compile-time pins for Cloud API authentication rules and `this.user()`
 * typing (spec issues/2026-12-12-walde-user-pools/04-cloud_api_authentication.md).
 *
 * `tsconfig.typecheck.json` compiles all `.typecheck.ts` files together under
 * an unaugmented `WaldeUserPoolRegistry` (pinned by `auth-future.typecheck.ts`),
 * so default-pool registry lookups are pinned via `WaldeApiUserFrom<TAuth, MockRegistry>`
 * here AND via a dedicated augmented-registry `tsc` test in `auth-augmented.spec.ts`.
 */
import type { Option } from '@/std';

import { WaldeApi } from '../api';
import { WaldeAuth, type WaldeApiUserFrom, type WaldeAuthRule } from '../auth-rule';
import type { WaldeUser } from '../auth/walde-user';
import { WaldeUserAttribute } from '../user-attribute';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool } from '../user-pool';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class CustomersUserPool extends WaldeUserPool {
  static readonly default = true;
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
    member: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string(),
    plan: WaldeUserAttribute.string().optional(),
    seats: WaldeUserAttribute.number(),
    beta: WaldeUserAttribute.boolean().optional(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    support: WaldeUserGroup.group(),
    ops: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    department: WaldeUserAttribute.string(),
  };
}

// 1. Public handler: this.user() is never, so any property read fails to compile.
class PublicApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.public();

  async handler(): Promise<void> {
    const caller: never = this.user();
    // @ts-expect-error — public handler has no signed-in user (never)
    const id = this.user().id;
    void caller;
    void id;
  }
}

// 2. No auth on a project without pools (unaugmented registry): this.user() is never.
class NoPoolsDefaultApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();

  async handler(): Promise<void> {
    const caller: never = this.user();
    // @ts-expect-error — without declared pools, omitted auth is public (never)
    const id = this.user().id;
    void caller;
    void id;
  }
}

// 3. Explicit pool(P) handler: this.user() returns WaldeUser<typeof P> directly (never Option).
class StaffOnlyApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(StaffUserPool);

  async handler(): Promise<void> {
    const user: WaldeUser<typeof StaffUserPool> = this.user();
    const id: string = user.id;
    const dept: string = user.attributes.department;
    const isSupport: boolean = user.inGroup('support');
    // @ts-expect-error — unknown group on StaffUserPool
    user.inGroup('admin');
    // @ts-expect-error — required rule never returns an Option
    user.isSome();
    void id;
    void dept;
    void isSupport;
  }
}

// 4. Explicit pool(P).optional() handler: this.user() returns Option<WaldeUser<typeof P>>.
class StaffOptionalApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(StaffUserPool).optional();

  async handler(): Promise<void> {
    const maybeUser: Option<WaldeUser<typeof StaffUserPool>> = this.user();
    // @ts-expect-error — optional handler returns Option, not direct WaldeUser
    const directId: string = maybeUser.id;
    if (maybeUser.isSome()) {
      const dept: string = maybeUser.value.attributes.department;
      const ok: boolean = maybeUser.value.inGroup('ops');
      void dept;
      void ok;
    }
    void directId;
  }
}

// 5. Explicit pool(P).groups(...), pool(P).allGroups(...), pool(P).users(...).
class CustomerGroupsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(CustomersUserPool).groups('admin', 'editor');

  async handler(): Promise<void> {
    const user = this.user();
    const company: string = user.attributes.companyName;
    const plan: Option<string> = user.attributes.plan;
    const seats: number = user.attributes.seats;
    const beta: Option<boolean> = user.attributes.beta;
    const ok: boolean = user.inGroup('member');
    // @ts-expect-error — optional custom attribute is Option<string>, not string
    const rawPlan: string = user.attributes.plan;
    void company;
    void plan;
    void seats;
    void beta;
    void ok;
    void rawPlan;
  }
}

class CustomerAllGroupsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(CustomersUserPool).allGroups('admin', 'editor');

  async handler(): Promise<void> {
    const user: WaldeUser<typeof CustomersUserPool> = this.user();
    void user.attributes.companyName;
  }
}

class CustomerUsersApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(CustomersUserPool).users('alice@acme.com');

  async handler(): Promise<void> {
    const user: WaldeUser<typeof CustomersUserPool> = this.user();
    void user.email;
  }
}

// 6. Multi-pool anyOf: this.user() is a union narrowed by isFrom(PoolClass).
class SharedTicketApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.anyOf(
    WaldeAuth.pool(CustomersUserPool),
    WaldeAuth.pool(StaffUserPool).groups('support'),
  );

  async handler(): Promise<void> {
    const user = this.user();
    if (user.isFrom(StaffUserPool)) {
      const dept: string = user.attributes.department;
      const isSupport: boolean = user.inGroup('support');
      // @ts-expect-error — CustomersUserPool attribute does not exist after narrowing to StaffUserPool
      const company = user.attributes.companyName;
      // @ts-expect-error — CustomersUserPool group does not exist after narrowing to StaffUserPool
      user.inGroup('admin');
      void dept;
      void isSupport;
      void company;
    } else {
      const company: string = user.attributes.companyName;
      const isAdmin: boolean = user.inGroup('admin');
      // @ts-expect-error — StaffUserPool attribute does not exist in else branch
      const dept = user.attributes.department;
      void company;
      void isAdmin;
      void dept;
    }
  }
}

// 7. Invalid builder calls are rejected at compile time.
function pinInvalidBuilders(): void {
  // @ts-expect-error — unknown group name rejected by pool(P).groups
  WaldeAuth.pool(StaffUserPool).groups('nonexistent');
  // @ts-expect-error — unknown group name rejected by pool(P).allGroups
  WaldeAuth.pool(StaffUserPool).allGroups('support', 'nonexistent');
  // @ts-expect-error — groups requires at least one name
  WaldeAuth.pool(StaffUserPool).groups();
  // @ts-expect-error — allGroups requires at least one name
  WaldeAuth.pool(StaffUserPool).allGroups();
  // @ts-expect-error — users requires at least one identifier
  WaldeAuth.pool(StaffUserPool).users();
  // @ts-expect-error — anyOf requires at least two branches
  WaldeAuth.anyOf(WaldeAuth.pool(StaffUserPool));
  // @ts-expect-error — public() is not a valid anyOf branch
  WaldeAuth.anyOf(WaldeAuth.public(), WaldeAuth.pool(StaffUserPool));
  // @ts-expect-error — optional() is not a valid anyOf branch
  WaldeAuth.anyOf(WaldeAuth.optional(), WaldeAuth.pool(StaffUserPool));
  WaldeAuth.anyOf(
    // @ts-expect-error — nested anyOf is not a valid anyOf branch
    WaldeAuth.anyOf(WaldeAuth.pool(CustomersUserPool), WaldeAuth.pool(StaffUserPool)),
    WaldeAuth.pool(StaffUserPool),
  );
}

// 8. Registry-parameterized resolution for omitted auth, optional(), and default-pool rules.
interface MockRegistry {
  pools: {
    customers: typeof CustomersUserPool;
    staff: typeof StaffUserPool;
  };
  default: typeof CustomersUserPool;
}

function pinRegistryParameterizedUserTypes(): void {
  const defaultRuleUser = (user: WaldeApiUserFrom<WaldeAuthRule, MockRegistry>): void => {
    const company: string = user.attributes.companyName;
    const isAdmin: boolean = user.inGroup('admin');
    // @ts-expect-error — unknown group on default pool
    user.inGroup('support');
    void company;
    void isAdmin;
  };

  const optionalDefaultUser = (
    user: WaldeApiUserFrom<ReturnType<typeof WaldeAuth.optional>, MockRegistry>,
  ): void => {
    const checked: Option<WaldeUser<typeof CustomersUserPool>> = user;
    void checked;
  };

  const publicUser = (user: WaldeApiUserFrom<ReturnType<typeof WaldeAuth.public>, MockRegistry>): never =>
    user;

  void defaultRuleUser;
  void optionalDefaultUser;
  void publicUser;
}

void PublicApi;
void NoPoolsDefaultApi;
void StaffOnlyApi;
void StaffOptionalApi;
void CustomerGroupsApi;
void CustomerAllGroupsApi;
void CustomerUsersApi;
void SharedTicketApi;
void pinInvalidBuilders;
void pinRegistryParameterizedUserTypes;
