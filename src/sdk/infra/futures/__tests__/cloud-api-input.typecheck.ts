/**
 * Compile-time pins for the inputs of `walde.cloud().api()` (`npm run test:types`, #1884):
 * - a registered input written with mutable arrays (`T[]`, as zod infers it) accepts
 *   `readonly T[]`, at the top level and nested inside objects and arrays
 * - a mutable value still fits, and a no-input API still takes no argument
 * - a wrong element type, a missing field, and an excess field are still refused
 * - the output type is the registered one, unchanged (its arrays stay mutable)
 * - an API whose input is `WaldeRawRequest`, of this copy of the SDK or another, has no method (#2078)
 * - `WaldeApiInput` keeps primitives, branded strings, dates, and unions member by member
 */
import { MakeWalde } from '@/sdk/make-walde';
import type { WaldeApiInput } from '@/sdk/domain/entities/api';
import type { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';

interface LedgerLine {
  account: string;
  amount: number;
  tags: string[];
}

interface PostEntryInput {
  description: string;
  lines: LedgerLine[];
  tags: string[];
  matrix: number[][];
  bank?: { references: string[] };
}

/** The class as another copy of the SDK declares it: private members of its own, the same public ones. */
declare class OtherCopyRawRequest {
  readonly #body: Uint8Array;
  get method(): string;
  get path(): string;
  get query(): string;
  get headers(): Readonly<Record<string, string>>;
  get body(): Uint8Array;
  header(name: string): { isSome(): boolean };
  text(): string;
}

interface PostEntryOutput {
  id: string;
  warnings: string[];
}

declare module '../../../domain/entities/api' {
  interface WaldeApiRegistry {
    readonlyPinPostEntry: { input: PostEntryInput; output: PostEntryOutput };
    readonlyPinTag: { input: string[]; output: number };
    rawPinWebhook: { input: WaldeRawRequest; output: void };
    rawPinOtherCopy: { input: OtherCopyRawRequest; output: void };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rawPinAny: { input: any; output: string };
    rawPinObject: { input: { query: string; body: string }; output: string };
    readonlyPinList: { input: undefined; output: readonly string[] };
  }
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<T extends true>(): T | undefined {
  return undefined;
}

function pinReadonlyInputsAccepted(): void {
  const api = MakeWalde({ url: 'https://example.com' }).cloud().api();

  const tags: readonly string[] = ['food'];
  const lines: readonly { readonly account: string; readonly amount: number; readonly tags: readonly string[] }[] = [
    { account: 'cash', amount: 10, tags },
  ];
  const matrix: readonly (readonly number[])[] = [[1, 2]];
  const references: readonly string[] = ['ref-1'];

  // Top-level, nested-in-object, nested-in-array, and array-of-arrays readonly inputs
  void api.readonlyPinPostEntry({ description: 'lunch', lines, tags, matrix, bank: { references } }).resolve();
  // A readonly array as the whole input
  void api.readonlyPinTag(tags).resolve();

  // Mutable values still fit
  const mutableLines: LedgerLine[] = [{ account: 'cash', amount: 10, tags: ['food'] }];
  void api.readonlyPinPostEntry({ description: 'lunch', lines: mutableLines, tags: ['a'], matrix: [[1]] }).resolve();

  // A no-input API still takes no argument
  void api.readonlyPinList().resolve();
}

function pinWrongInputsRefused(): void {
  const api = MakeWalde({ url: 'https://example.com' }).cloud().api();
  const numbers: readonly number[] = [1];

  // @ts-expect-error — a readonly array of the wrong element type is refused
  void api.readonlyPinTag(numbers);
  void api.readonlyPinPostEntry({
    description: 'lunch',
    // @ts-expect-error — a nested element of the wrong type is refused
    lines: [{ account: 'cash', amount: '10', tags: [] }],
    tags: [],
    matrix: [],
  });
  // @ts-expect-error — a missing required field is refused
  void api.readonlyPinPostEntry({ description: 'lunch', lines: [], tags: [] });
  // @ts-expect-error — an excess field is refused
  void api.readonlyPinPostEntry({ description: 'lunch', lines: [], tags: [], matrix: [], extra: true });
}

function pinRawRequestsHaveNoMethod(): void {
  const api = MakeWalde({ url: 'https://example.com' }).cloud().api();

  // @ts-expect-error — a raw API is for callers outside Walde
  void api.rawPinWebhook;
  // @ts-expect-error — also when the type comes from another copy of the SDK
  void api.rawPinOtherCopy;
  void api.rawPinAny({ anything: true }).resolve();
  void api.rawPinObject({ query: 'a', body: 'b' }).resolve();
  void api.readonlyPinList().resolve();
}

async function pinOutputsUnchanged(): Promise<void> {
  const api = MakeWalde({ url: 'https://example.com' }).cloud().api();
  const posted = await api.readonlyPinPostEntry({ description: 'x', lines: [], tags: [], matrix: [] }).resolve();
  if (posted.isOk()) {
    assertType<Equal<typeof posted.value, PostEntryOutput>>();
    // The output's arrays stay mutable
    posted.value.warnings.push('ok');
  }
  const counted = await api.readonlyPinTag([]).resolve();
  if (counted.isOk()) {
    assertType<Equal<typeof counted.value, number>>();
  }
}

function pinInputMapping(): void {
  type Brand = string & { readonly __brand: 'AccountCode' };
  assertType<Equal<WaldeApiInput<string>, string>>();
  assertType<Equal<WaldeApiInput<Brand>, Brand>>();
  assertType<Equal<WaldeApiInput<Date>, Date>>();
  assertType<Equal<WaldeApiInput<undefined>, undefined>>();
  assertType<Equal<WaldeApiInput<string[]>, readonly string[]>>();
  assertType<Equal<WaldeApiInput<[string, number[]]>, readonly [string, readonly number[]]>>();
  assertType<
    Equal<
      WaldeApiInput<{ kind: 'a'; ids: string[] } | { kind: 'b' }>,
      { readonly kind: 'a'; readonly ids: readonly string[] } | { readonly kind: 'b' }
    >
  >();
  assertType<Equal<WaldeApiInput<Record<string, number[]>>, { readonly [key: string]: readonly number[] }>>();
}

void pinReadonlyInputsAccepted;
void pinWrongInputsRefused;
void pinRawRequestsHaveNoMethod;
void pinOutputsUnchanged;
void pinInputMapping;
