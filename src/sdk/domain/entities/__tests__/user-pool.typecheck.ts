/**
 * Compile-time pins for the user pool authoring surface (`npm run test:types`).
 */
import type { Option } from '@/std';
import { WaldeUserAttribute } from '../user-attribute';
import type { WaldeUserAttributeDefinition, WaldeUserAttributeType } from '../user-attribute';
import { WaldeUserGroup } from '../user-group';
import type { WaldeUserGroupDefinition } from '../user-group';
import { WaldeUserPool, userPoolUsername } from '../user-pool';
import type {
  WaldeUserPoolAttributeValues,
  WaldeUserPoolClass,
  WaldeUserPoolGroupName,
  WaldeUserPoolMfa,
  WaldeUserPoolPasswordPolicy,
  WaldeUserPoolRegistry,
} from '../user-pool';

class EmptyUserPool extends WaldeUserPool {}

class ExplicitEmptyGroupsUserPool extends WaldeUserPool {
  static readonly groups = {};
  static readonly attributes = {};
}

class RichUserPool extends WaldeUserPool {
  static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;
  static readonly mfa = WaldeUserPool.MFA_OPTIONAL;
  static readonly terminationProtection = WaldeUserPool.TERMINATION_PROTECTION_DISABLED;
  static readonly default = true;
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
    legacy: WaldeUserGroup.group().unprotected(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string(),
    plan: WaldeUserAttribute.string().optional(),
    seats: WaldeUserAttribute.number(),
    ratio: WaldeUserAttribute.number().optional(),
    active: WaldeUserAttribute.boolean(),
    beta: WaldeUserAttribute.boolean().optional(),
  };
}

function literalOverridesKeepTheirLiteralTypes(): void {
  const selfSignUp: true = RichUserPool.selfSignUp;
  const mfa: 'optional' = RichUserPool.mfa;
  const protection: false = RichUserPool.terminationProtection;
  const isDefault: true = RichUserPool.default;
  const protectedGroup: WaldeUserGroupDefinition<true> = RichUserPool.groups.admin;
  const unprotectedGroup: WaldeUserGroupDefinition<false> = RichUserPool.groups.legacy;
  const requiredAttr: WaldeUserAttributeDefinition<'string', true> = RichUserPool.attributes.companyName;
  const optionalAttr: WaldeUserAttributeDefinition<'string', false> = RichUserPool.attributes.plan;

  // @ts-expect-error — literal override rejects other value
  const wrongMfa: 'off' = RichUserPool.mfa;
  // @ts-expect-error — protected group is not unprotected
  const wrongGroup: WaldeUserGroupDefinition<false> = RichUserPool.groups.admin;
  // @ts-expect-error — optional attribute is not required
  const wrongAttr: WaldeUserAttributeDefinition<'string', true> = RichUserPool.attributes.plan;

  void selfSignUp;
  void mfa;
  void protection;
  void isDefault;
  void protectedGroup;
  void unprotectedGroup;
  void requiredAttr;
  void optionalAttr;
  void wrongMfa;
  void wrongGroup;
  void wrongAttr;
}

function groupNameTypeExtractsDeclaredKeysAndNeverWhenEmpty(): void {
  const g1: WaldeUserPoolGroupName<typeof RichUserPool> = 'admin';
  const g2: WaldeUserPoolGroupName<typeof RichUserPool> = 'editor';
  const g3: WaldeUserPoolGroupName<typeof RichUserPool> = 'legacy';
  // @ts-expect-error — undeclared group name is rejected
  const badGroup: WaldeUserPoolGroupName<typeof RichUserPool> = 'unknown';

  type EmptyGroupName = WaldeUserPoolGroupName<typeof EmptyUserPool>;
  type ExplicitEmptyGroupName = WaldeUserPoolGroupName<typeof ExplicitEmptyGroupsUserPool>;
  // @ts-expect-error — a pool that does not redeclare groups has no group names (never)
  const emptyGroup: EmptyGroupName = 'admin';
  // @ts-expect-error — a pool with groups = {} has no group names (never)
  const explicitEmptyGroup: ExplicitEmptyGroupName = 'admin';

  void g1;
  void g2;
  void g3;
  void badGroup;
  void emptyGroup;
  void explicitEmptyGroup;
}

function attributeValuesTypeMapsRequiredDirectAndOptionalToOption(): void {
  type RichAttrs = WaldeUserPoolAttributeValues<typeof RichUserPool>;
  const check = (attrs: RichAttrs): void => {
    const companyName: string = attrs.companyName;
    const plan: Option<string> = attrs.plan;
    const seats: number = attrs.seats;
    const ratio: Option<number> = attrs.ratio;
    const active: boolean = attrs.active;
    const beta: Option<boolean> = attrs.beta;

    // @ts-expect-error — optional attribute is Option<string>, not bare string
    const rawPlan: string = attrs.plan;
    // @ts-expect-error — required attribute is number, not string
    const wrongType: string = attrs.seats;
    // @ts-expect-error — attributes are readonly
    attrs.companyName = 'other';

    void companyName;
    void plan;
    void seats;
    void ratio;
    void active;
    void beta;
    void rawPlan;
    void wrongType;
  };

  type EmptyAttrs = WaldeUserPoolAttributeValues<typeof EmptyUserPool>;
  const emptyCheck = (attrs: EmptyAttrs): void => {
    // @ts-expect-error — empty pool has no attributes
    const missing = attrs.companyName;
    void missing;
  };

  void check;
  void emptyCheck;
}

function exportedTypesAreAssignable(): void {
  const poolClass: WaldeUserPoolClass = RichUserPool;
  const emptyPoolClass: WaldeUserPoolClass = EmptyUserPool;
  const mfa: WaldeUserPoolMfa = 'required';
  const attrType: WaldeUserAttributeType = 'boolean';
  const policy: WaldeUserPoolPasswordPolicy = WaldeUserPool.passwordPolicy;
  const registry: WaldeUserPoolRegistry = {};
  const username: string = userPoolUsername('Ada@Example.com');

  void poolClass;
  void emptyPoolClass;
  void mfa;
  void attrType;
  void policy;
  void registry;
  void username;
}

void literalOverridesKeepTheirLiteralTypes;
void groupNameTypeExtractsDeclaredKeysAndNeverWhenEmpty;
void attributeValuesTypeMapsRequiredDirectAndOptionalToOption;
void exportedTypesAreAssignable;
