/**
 * Compile-time pins for Part 3 frontend authentication flows (`npm run test:types`):
 * - `signIn()` and `signUp()` do not exist without `password(...)`
 * - `confirm()` does not exist without `code(...)`
 * - `resetPassword()` requires both `code(...)` and `password(...)` in either order
 * - `profile(...)` accepts `{ name }` only (`attributes` does not compile)
 * - `user({ username })` and `user({ id })` do not compile
 * - Unaugmented `WaldeUserPoolRegistry` makes `UserPoolName` and `DefaultUserPoolName`
 *   `never` while `walde.auth()` still compiles
 * - Registry lookup helpers derive exact pool names, default pool, groups, and attributes
 */
import type { Option } from '@/std';
import { MakeWalde } from '@/sdk/make-walde';
import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import type {
  DefaultUserPoolName,
  DefaultUserPoolNameFrom,
  UserPoolAttributesFrom,
  UserPoolGroupsFrom,
  UserPoolName,
  UserPoolNameFrom,
} from '@/sdk/domain/entities/user-pool-auth-types';
import type { WaldeSignInOutcome } from '@/sdk/domain/entities/auth/sign-in-outcome';

function pinCarrierAndIdentityRequirements(): void {
  const walde = MakeWalde({ url: 'https://example.com' });

  // When WaldeUserPoolRegistry is empty, walde.auth() still compiles
  const auth = walde.auth();

  // @ts-expect-error — with no registered pools, named pool lookup does not compile
  walde.auth('staff');

  const ada = auth.user({ email: 'ada@example.com' });

  // @ts-expect-error — user({ username }) does not compile
  auth.user({ username: 'ada' });
  // @ts-expect-error — user({ id }) does not compile
  auth.user({ id: 'sub-123' });
  // @ts-expect-error — extra selector properties do not compile
  auth.user({ email: 'ada@example.com', username: 'ada' });

  // Verbs that need no carrier exist immediately
  void ada.resendCode().resolve();
  void ada.forgotPassword().resolve();

  // @ts-expect-error — signIn() does not exist without password(...)
  ada.signIn();
  // @ts-expect-error — signUp() does not exist without password(...)
  ada.signUp();
  // @ts-expect-error — confirm() does not exist without code(...)
  ada.confirm();
  // @ts-expect-error — resetPassword() does not exist without code(...) and password(...)
  ada.resetPassword();

  // With password only
  const withPassword = ada.password('StrongPassword1!');
  void withPassword.signIn().resolve();
  void withPassword.signUp().resolve();
  void withPassword.profile({ name: 'Ada Lovelace' }).signUp().resolve();
  // @ts-expect-error — resetPassword() still needs code(...)
  withPassword.resetPassword();
  // @ts-expect-error — confirm() still needs code(...)
  withPassword.confirm();

  // With code only
  const withCode = ada.code('482910');
  void withCode.confirm().resolve();
  // @ts-expect-error — resetPassword() still needs password(...)
  withCode.resetPassword();
  // @ts-expect-error — signIn() still needs password(...)
  withCode.signIn();

  // With both code and password (either order)
  void ada.code('193847').password('BrandNewPassword1!').resetPassword().resolve();
  void ada.password('BrandNewPassword1!').code('193847').resetPassword().resolve();

  // Profile accepts { name } only
  void ada.profile({ name: 'Ada Lovelace' }).password('StrongPassword1!').signUp().resolve();
  // @ts-expect-error — profile(...) rejects attributes
  ada.profile({ name: 'Ada Lovelace', attributes: { companyName: 'Acme' } });
  // @ts-expect-error — profile(...) rejects attributes alone
  ada.profile({ attributes: { companyName: 'Acme' } });
  // @ts-expect-error — profile(...) requires name
  ada.profile({});

  // Session chains
  const session = auth.session();
  void session.resolve();
  const unsub: () => void = session.onChange((user) => {
    if (user.isSome()) {
      const id: string = user.value.id;
      const email: string = user.value.email;
      const username: string = user.value.username;
      const verified: boolean = user.value.emailVerified;
      const displayName: Option<string> = user.value.name;
      void id;
      void email;
      void username;
      void verified;
      void displayName;
    }
  });
  void session.password({ current: 'Old1!', next: 'New1!' }).change().resolve();
  void session.mfa().setup().resolve();
  void session.mfa().code('123456').enable().resolve();
  void session.mfa().disable().resolve();
  void session.signOut().resolve();
  void unsub;

  // Discriminated union narrowing on WaldeSignInOutcome
  const handleOutcome = (outcome: WaldeSignInOutcome): void => {
    if (outcome.status === 'signed-in') {
      const id: string = outcome.user.id;
      void id;
    } else if (outcome.status === 'new-password-required') {
      void outcome.password('Perm1!').set().resolve();
    } else if (outcome.status === 'mfa-required') {
      void outcome.code('123456').confirm().resolve();
    } else if (outcome.status === 'mfa-setup-required') {
      const s: string = outcome.secret;
      const u: string = outcome.uri;
      void s;
      void u;
      void outcome.code('123456').verify().resolve();
    }
  };
  void handleOutcome;
}

function pinRegistryLookups(): void {
  // Unaugmented registry -> never
  const emptyNameCheck = (value: UserPoolName): never => value;
  const emptyDefaultCheck = (value: DefaultUserPoolName): never => value;
  void emptyNameCheck;
  void emptyDefaultCheck;

  class MembersUserPool extends WaldeUserPool {
    static readonly default = true;
    static readonly groups = {
      admin: WaldeUserGroup.group(),
      member: WaldeUserGroup.group(),
    };
    static readonly attributes = {
      companyName: WaldeUserAttribute.string().optional(),
      seats: WaldeUserAttribute.number(),
    };
  }

  class StaffUserPool extends WaldeUserPool {
    static readonly groups = {
      support: WaldeUserGroup.group(),
    };
    static readonly attributes = {
      department: WaldeUserAttribute.string(),
    };
  }

  interface MockRegistry {
    pools: {
      members: typeof MembersUserPool;
      staff: typeof StaffUserPool;
    };
    default: typeof MembersUserPool;
  }

  const p1: UserPoolNameFrom<MockRegistry> = 'members';
  const p2: UserPoolNameFrom<MockRegistry> = 'staff';
  // @ts-expect-error — undeclared pool name
  const pBad: UserPoolNameFrom<MockRegistry> = 'other';

  const defPool: DefaultUserPoolNameFrom<MockRegistry> = 'members';
  // @ts-expect-error — staff is not the default pool
  const notDefPool: DefaultUserPoolNameFrom<MockRegistry> = 'staff';

  const memberGroup: UserPoolGroupsFrom<MockRegistry, 'members'> = 'admin';
  // @ts-expect-error — support belongs to staff, not members
  const wrongGroup: UserPoolGroupsFrom<MockRegistry, 'members'> = 'support';

  const staffGroup: UserPoolGroupsFrom<MockRegistry, 'staff'> = 'support';

  const checkAttrs = (attrs: UserPoolAttributesFrom<MockRegistry, 'members'>): void => {
    const company: Option<string> = attrs.companyName;
    const seats: number = attrs.seats;
    // @ts-expect-error — optional attribute is Option<string>
    const rawCompany: string = attrs.companyName;
    void company;
    void seats;
    void rawCompany;
  };

  void p1;
  void p2;
  void pBad;
  void defPool;
  void notDefPool;
  void memberGroup;
  void wrongGroup;
  void staffGroup;
  void checkAttrs;
}

void pinCarrierAndIdentityRequirements;
void pinRegistryLookups;

function pinGoogleSignIn(): void {
  const google = MakeWalde({ url: 'https://example.com' }).auth().google();

  google.signIn();
  google.signIn({ redirect: '/account' });
  // @ts-expect-error — the redirect is a path string
  google.signIn({ redirect: 42 });

  const pending = async (): Promise<void> => {
    const completed = await google.completeSignIn().resolve();
    if (completed.isOk()) {
      const redirect: string = completed.value.redirect;
      const id: string = completed.value.user.id;
      void redirect;
      void id;
    }
    const started = await google.signIn().resolve();
    if (started.isOk()) {
      const nothing: undefined = started.value;
      void nothing;
    }
  };
  void pending;
}

void pinGoogleSignIn;
