/**
 * Compile-time pins for the auth preset (`npm run test:types`): `userPool()`
 * keeps the literal group and attribute types a subclass overrides, and
 * hands a `pool` override's type over unchanged.
 */
import type { Option } from '@/std';
import type { WaldePresetApi } from '@/sdk/domain/entities/preset';
import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import type { WaldeUserPoolAttributeValues, WaldeUserPoolClass, WaldeUserPoolGroupName } from '@/sdk/domain/entities/user-pool';
import type { WaldeAuthMe } from '../auth-me';
import { WaldeAuthPreset, type WaldeAuthPresetUserPool } from '../auth-preset';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function expectType<T extends true>(): T | undefined {
  return undefined;
}

class Auth extends WaldeAuthPreset {}

class Members extends WaldeAuthPreset {
  static readonly poolName = 'members';
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    plan: WaldeUserAttribute.string().optional(),
    seats: WaldeUserAttribute.number(),
  };
}

class CustomersUserPool extends WaldeUserPool {
  static readonly selfSignUp = true;
  static readonly groups = { vip: WaldeUserGroup.group() };
}

class Handed extends WaldeAuthPreset {
  static readonly pool = CustomersUserPool;
}

// The default form: a pool class with no groups of its own.
const defaultPool = Auth.userPool();
const defaultPoolClass: WaldeUserPoolClass = defaultPool;
expectType<Equal<WaldeUserPoolGroupName<typeof defaultPool>, never>>();

// The overrides form keeps the literal group names and attribute types.
const membersPool = Members.userPool();
const membersPoolClass: WaldeUserPoolClass = membersPool;
expectType<Equal<WaldeUserPoolGroupName<typeof membersPool>, 'admin' | 'editor'>>();
expectType<Equal<WaldeUserPoolGroupName<WaldeAuthPresetUserPool<typeof Members>>, 'admin' | 'editor'>>();
declare const values: WaldeUserPoolAttributeValues<typeof membersPool>;
const seats: number = values.seats;
const plan: Option<string> = values.plan;
// @ts-expect-error — "support" is not a group of the members pool
const support: WaldeUserPoolGroupName<typeof membersPool> = 'support';

// The pool form hands the declared class over unchanged.
expectType<Equal<WaldeAuthPresetUserPool<typeof Handed>, typeof CustomersUserPool>>();
const handed: typeof CustomersUserPool = Handed.userPool();

// The `me` API types as the generated registry names it.
type AuthMe = WaldePresetApi<typeof Auth, 'me'>;
expectType<Equal<AuthMe['input'], undefined>>();
expectType<Equal<AuthMe['output'], WaldeAuthMe>>();

void defaultPoolClass;
void membersPoolClass;
void seats;
void plan;
void support;
void handed;
