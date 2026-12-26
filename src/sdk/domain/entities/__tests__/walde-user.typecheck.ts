/**
 * Compile-time pins for `WaldeUser`, which is a type (the signed-in user of a
 * site's pool) and a value (the ways to name a Walde user) under one name.
 * Both entry points have to export both meanings.
 */
import { WaldeInbox as WaldeInboxInBrowser, WaldeUser as WaldeUserInBrowser, type WaldeUserByEmail as WaldeUserByEmailInBrowser } from '../../../../browser';
import { WaldeInbox, WaldeUser, type WaldeNoteRecipient, type WaldePlatformTool, type WaldeUserByEmail, type WaldeUserFromInput } from '../../../index';
import { WaldeUserPool } from '../user-pool';

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

function pin<T extends true>(): void {
  void (undefined as unknown as T);
}

class StaffUserPool extends WaldeUserPool {}

// 1. The value names a Walde user by address, in the form a recipient has.
pin<Equals<ReturnType<typeof WaldeUser.email>, WaldeUserByEmail>>();
pin<Equals<WaldeUserByEmail, { readonly kind: 'email'; readonly email: string }>>();
const anna: WaldeUserByEmail = WaldeUser.email('anna@pizzeria.example');
const annaInBrowser: WaldeUserByEmailInBrowser = WaldeUserInBrowser.email('anna@pizzeria.example');

// @ts-expect-error — an address is required
WaldeUser.email();
// @ts-expect-error — a user id is not an address
WaldeUser.email({ scope: 'walde', userId: 'u-1' });
// @ts-expect-error — the answer is read-only
anna.email = 'someone@else.example';

// The other ways to name a user, for the notes of an agent.
const reader: WaldeNoteRecipient[] = [WaldeUser.root(), WaldeUser.all(), WaldeUser.fromInput('ownerEmail'), anna];
pin<Equals<ReturnType<typeof WaldeInbox.note>, WaldePlatformTool>>();
WaldeInboxInBrowser.note({ to: WaldeUserInBrowser.root() });
// @ts-expect-error — a note has a recipient
WaldeInbox.note({});
// @ts-expect-error — an address alone names nobody
WaldeInbox.note({ to: 'anna@pizzeria.example' });
// @ts-expect-error — a person is neither the root user nor everybody, as the channels need
const person: WaldeUserByEmail | WaldeUserFromInput = WaldeUser.all();

// 2. The type of the same name stays the signed-in user of a pool, in both entries.
pin<Equals<WaldeUser<typeof StaffUserPool>['email'], string>>();
pin<Equals<WaldeUser<typeof StaffUserPool>, WaldeUserInBrowser<typeof StaffUserPool>>>();

// @ts-expect-error — a way to name a user is not a signed-in user
const signedIn: WaldeUser<typeof StaffUserPool> = anna;

void reader;
void person;
void annaInBrowser;
void signedIn;
