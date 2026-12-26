/**
 * Compile-time pins for case grants and `this.cloud().cases()` and `.case(...)`
 * (issue #2074): an operation the grants do not cover does not compile, a
 * person is a `CaseUser` or the value of `this.user()`, and an optional
 * `this.user()` is refused until the handler has looked whether it has one.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import type {
  AttachedCaseFile,
  CaseReference,
  CaseUser,
  OpenedCaseFile,
  PostedCaseComment,
  StartedTaskExecution,
  WaldeCaseEventPage,
  WaldeCaseFile,
  WaldeCasePage,
  WaldeCloud,
  WaldeCloudCase,
} from '../../../index';
import { WaldeApi, WaldeAuth, WaldeCases, WaldeForbiddenError, WaldeStore, WaldeTool, WaldeUserGroup, WaldeUserPool } from '../../../index';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

function pin<T extends true>(): void {
  void (undefined as unknown as T);
}

type Answer<T> = Promise<Result<T, WaldeError>>;

class CustomersUserPool extends WaldeUserPool {}
class StaffUserPool extends WaldeUserPool {
  static readonly groups = { admins: WaldeUserGroup.group() };
}
class NotesStore extends WaldeStore {}

const staff: CaseUser = { scope: 'walde', userId: 'u-1' };

// 1. The first sample of the design, which is binding: a customer's own requests.
interface MyRequestsOutput {
  readonly requests: readonly { readonly number: number; readonly title: string; readonly done: boolean }[];
}

class MyRequests extends WaldeApi<undefined, MyRequestsOutput> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly permissions = [WaldeCases.grant().read()];

  async handler(): Promise<MyRequestsOutput> {
    const page = (await this.cloud().cases()
      .list({ requester: this.user(), limit: 20 })
      .resolve()).unwrap();
    return { requests: page.items.map((item) => ({ number: item.reference, title: item.title, done: item.status === 'resolved' })) };
  }
}

// 2. The second one: a customer writes to their own request.
class AddComment extends WaldeApi<{ readonly number: number; readonly text: string }, { readonly posted: true }> {
  readonly inputSchema = acceptingSchema<{ readonly number: number; readonly text: string }>();
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly permissions = [WaldeCases.grant().read().write()];

  async handler(input: { readonly number: number; readonly text: string }): Promise<{ readonly posted: true }> {
    const item = this.cloud().case({ reference: input.number });
    const current = (await item.get().resolve()).unwrap();
    if (!current.requester.is(this.user())) {
      throw new WaldeForbiddenError('This request belongs to someone else');
    }
    await item.comment({ text: input.text, onBehalfOf: this.user() }).resolve();
    return { posted: true };
  }
}

// 3. Every operation of `read`, with its answer. Nothing else compiles.
class ReadsCases extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(StaffUserPool).groups('admins');
  readonly permissions = [WaldeCases.grant().read()];

  async handler(): Promise<void> {
    const cases = this.cloud().cases();
    const page: Answer<WaldeCasePage<WaldeCloudCase>> = cases.list().resolve();
    void cases.list({ status: ['open', 'pending'], category: 'orders', tags: { vip: 'yes' }, workflow: 'refund', assignee: staff, cursor: '' });
    void cases.list({ assignee: this.user(), requester: { external: 'anna@example.com' } });
    const paths: Answer<readonly string[]> = cases.categories().resolve();
    // @ts-expect-error -- a task is no person, so it has no `me`.
    void cases.list({ assignee: 'me' });
    // @ts-expect-error -- the people of the tenant are not offered to cloud code.
    void cases.people();
    // @ts-expect-error -- startExecution needs WaldeCases.grant().runs().
    void cases.startExecution({ workflow: 'refund', state: {} });

    const item = this.cloud().case({ id: 'case-1' });
    const got: Answer<WaldeCloudCase> = item.get().resolve();
    const events: Answer<WaldeCaseEventPage> = item.events({ channel: 'worklog', order: 'newest', limit: 5 }).resolve();
    const files: Answer<readonly WaldeCaseFile[]> = item.files().resolve();
    const opened: Answer<OpenedCaseFile> = item.openFile({ id: 'file-1' }).resolve();
    void [page, paths, got, events, files, opened];

    // @ts-expect-error -- comment needs WaldeCases.grant().write().
    void item.comment({ text: 'Hello' });
    // @ts-expect-error -- setTitle needs write.
    void item.setTitle('Late parcel');
    // @ts-expect-error -- setCategory needs write.
    void item.setCategory('orders/late');
    // @ts-expect-error -- setTag needs write.
    void item.setTag('vip', 'yes');
    // @ts-expect-error -- removeTag needs write.
    void item.removeTag('vip');
    // @ts-expect-error -- edit needs write.
    void item.edit([{ kind: 'title', title: 'Late parcel' }]);
    // @ts-expect-error -- attachFile needs write.
    void item.attachFile({ name: 'a.txt', contentType: 'text/plain', body: new Uint8Array() });
    // @ts-expect-error -- assign needs manage.
    void item.assign({ user: staff });
    // @ts-expect-error -- setStatus needs manage.
    void item.setStatus({ status: 'in-work' });
    // @ts-expect-error -- resolveAs needs manage.
    void item.resolveAs({ resolution: 'completed' });
    // @ts-expect-error -- reopen needs manage.
    void item.reopen({ reason: 'The customer replied' });
    // @ts-expect-error -- startExecution needs runs.
    void item.startExecution({ workflow: 'refund', state: {} });
    // @ts-expect-error -- pauseExecution needs runs.
    void item.pauseExecution({ reason: 'The price list is wrong' });
    // @ts-expect-error -- resumeExecution needs runs.
    void item.resumeExecution();
    // @ts-expect-error -- cancelExecution needs runs.
    void item.cancelExecution();
    // @ts-expect-error -- delete needs WaldeCases.grant().delete().
    void item.delete();

    // Not offered to cloud code, whatever is granted.
    // @ts-expect-error -- take
    void item.take();
    // @ts-expect-error -- request
    void item.request();
    // @ts-expect-error -- retractComment
    void item.retractComment({ id: 'e-1', at: '' });
    // @ts-expect-error -- execution
    void item.execution();
    // @ts-expect-error -- getLatestState
    void item.getLatestState();
    // @ts-expect-error -- downloadFile writes to a disk.
    void item.downloadFile({ id: 'file-1', destPath: 'a.txt' });
  }
}

// 4. Every operation of `write`, with its reduced answer. Reads and the rest do not compile.
class WritesCases extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly permissions = [WaldeCases.grant().write()];

  async handler(): Promise<void> {
    const item = this.cloud().case({ reference: 7 });
    const onBehalfOf = this.user();
    const posted: Answer<PostedCaseComment> = item.comment({ text: 'Hello', kind: 'decision', onBehalfOf }).resolve();
    const titled: Answer<CaseReference> = item.setTitle('Late parcel', { onBehalfOf }).resolve();
    const filed: Answer<CaseReference> = item.setCategory('orders/late', { onBehalfOf }).resolve();
    const tagged: Answer<CaseReference> = item.setTag('vip', 'yes', { onBehalfOf }).resolve();
    const untagged: Answer<CaseReference> = item.removeTag('vip', { onBehalfOf }).resolve();
    const edited: Answer<CaseReference> = item.edit([{ kind: 'title', title: 'Late parcel' }], { onBehalfOf }).resolve();
    const bytes: Answer<AttachedCaseFile> = item.attachFile({ name: 'a.txt', contentType: 'text/plain', body: new Uint8Array(), onBehalfOf }).resolve();
    const blob: Answer<AttachedCaseFile> = item.attachFile({ name: 'a.txt', contentType: 'text/plain', body: new Blob([]) }).resolve();
    void [posted, titled, filed, tagged, untagged, edited, bytes, blob, item.setTitle('Late parcel')];

    // @ts-expect-error -- a task has no disk to read a path of.
    void item.attachFile({ path: 'a.txt' });
    // @ts-expect-error -- the content type is not guessed.
    void item.attachFile({ name: 'a.txt', body: new Uint8Array() });
    // @ts-expect-error -- a Walde user never signs in to the site.
    void item.comment({ text: 'Hello', onBehalfOf: staff });
    // @ts-expect-error -- get needs WaldeCases.grant().read().
    void item.get();
    // @ts-expect-error -- events needs read.
    void item.events();
    // @ts-expect-error -- files needs read.
    void item.files();
    // @ts-expect-error -- openFile needs read.
    void item.openFile({ id: 'file-1' });
    // @ts-expect-error -- list needs read.
    void this.cloud().cases().list({ requester: this.user() });
    // @ts-expect-error -- categories needs read.
    void this.cloud().cases().categories();
    // @ts-expect-error -- resolveAs needs manage.
    void item.resolveAs({ resolution: 'completed' });
  }
}

// 5. `manage` and `runs`, as the issue shows them.
class ManagesCases extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(StaffUserPool);
  readonly permissions = [WaldeCases.grant().manage().runs()];

  async handler(): Promise<void> {
    const onBehalfOf = this.user();
    const item = this.cloud().case({ id: 'case-1' });
    const assigned: Answer<CaseReference> = item.assign({ user: this.user(), onBehalfOf }).resolve();
    const set: Answer<CaseReference> = item.setStatus({ status: 'pending', reason: 'Waiting for the courier', onBehalfOf }).resolve();
    const resolved: Answer<CaseReference> = item.resolveAs({ resolution: 'completed', note: 'Refunded', onBehalfOf }).resolve();
    const reopened: Answer<CaseReference> = item.reopen({ reason: 'Customer replied', onBehalfOf }).resolve();
    const started: Answer<StartedTaskExecution> = this.cloud().cases().startExecution({
      workflow: 'handle-customer-request',
      state: { message: 'My parcel arrived damaged' },
      requester: this.user(),
      onBehalfOf,
    }).resolve();
    const again: Answer<StartedTaskExecution> = item.startExecution({ workflow: 'refund', state: {}, requestId: 'r-1', onBehalfOf }).resolve();
    pin<Equals<StartedTaskExecution['case'], CaseReference>>();
    const paused: Answer<CaseReference> = item.pauseExecution({ reason: 'The price list is wrong', executionId: 'run-1', onBehalfOf }).resolve();
    const resumed: Answer<CaseReference> = item.resumeExecution({ executionId: 'run-1', onBehalfOf }).resolve();
    const cancelled: Answer<CaseReference> = item.cancelExecution({ onBehalfOf }).resolve();
    void [assigned, set, resolved, reopened, started, again, paused, resumed, cancelled, item.resumeExecution(), item.cancelExecution(), item.assign({ user: staff })];

    // @ts-expect-error -- a case that waits says why.
    void item.setStatus({ status: 'pending' });
    // @ts-expect-error -- a run that is held says why.
    void item.pauseExecution({ onBehalfOf });
    // @ts-expect-error -- only a person takes a run back.
    void item.restoreExecution({ attemptId: 'classify.1.0.1' });
    // @ts-expect-error -- a second run keeps the requester of the case.
    void item.startExecution({ workflow: 'refund', state: {}, requester: staff });
    // @ts-expect-error -- get needs read, which manage does not include.
    void item.get();
    // @ts-expect-error -- comment needs write, which manage does not include.
    void item.comment({ text: 'Hello' });
    // @ts-expect-error -- delete needs a grant of its own, which manage does not include.
    void item.delete({ onBehalfOf });
  }
}

// 6. `delete` alone, which allows nothing else. A customer's cases are not deleted together from here.
class DeletesCases extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(StaffUserPool);
  readonly permissions = [WaldeCases.grant().delete()];

  async handler(): Promise<void> {
    const item = this.cloud().case({ id: 'case-1' });
    const deleted: Answer<CaseReference> = item.delete({ onBehalfOf: this.user() }).resolve();
    void [deleted, item.delete()];
    // @ts-expect-error -- a Walde user never signs in to the site.
    void item.delete({ onBehalfOf: staff });
    // @ts-expect-error -- get needs read, which delete does not include.
    void item.get();
    // @ts-expect-error -- resolveAs needs manage, which delete does not include.
    void item.resolveAs({ resolution: 'completed' });
    // @ts-expect-error -- deleteCustomer is not offered to cloud code.
    void this.cloud().cases().deleteCustomer({ requester: { external: 'anna@example.com' } });
  }
}

// 7. An optional user: the handler has to look whether somebody is signed in.
class MaybeSignedIn extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly auth = WaldeAuth.pool(CustomersUserPool).optional();
  readonly permissions = [WaldeCases.grant().read().write().manage().runs()];

  async handler(): Promise<void> {
    const caller = this.user();
    const item = this.cloud().case({ reference: 7 });
    const current = (await item.get().resolve()).unwrap();
    // @ts-expect-error -- nobody may be signed in, and the filter would be missing.
    void this.cloud().cases().list({ requester: caller });
    // @ts-expect-error -- nobody may be signed in.
    void current.requester.is(caller);
    // @ts-expect-error -- nobody may be signed in.
    void item.comment({ text: 'Hello', onBehalfOf: caller });
    // @ts-expect-error -- nobody may be signed in.
    void item.assign({ user: caller });
    if (caller.isSome()) {
      void this.cloud().cases().list({ requester: caller.value });
      void current.requester.is(caller.value);
      void item.comment({ text: 'Hello', onBehalfOf: caller.value });
    }
  }
}

// 8. What `get` and `list` answer about the requester, with its kinds as the admin SDK has them.
function requesterOf({ requester }: WaldeCloudCase): string {
  switch (requester.kind) {
    case 'user':
      return requester.user.userId;
    case 'external':
      return requester.identifier;
    case 'none':
      return 'nobody';
  }
}

// 9. No grant on cases: both chains are there, and every operation says what is missing.
class TouchesNoCases extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [NotesStore.grant().read()];

  async handler(): Promise<void> {
    // @ts-expect-error -- list needs WaldeCases.grant().read().
    void this.cloud().cases().list();
    // @ts-expect-error -- resolveAs needs WaldeCases.grant().manage().
    void this.cloud().case({ id: 'case-1' }).resolveAs({ resolution: 'completed' });
  }
}

pin<Equals<
  ThisParameterType<ReturnType<WaldeCloud<[]>['cases']>['list']>,
  'missing permission: add .grant().read() for this case to readonly permissions'
>>();

// 10. A tool has the same chains, and no `this.user()`.
class FindCase extends WaldeTool<{ readonly number: number }, string> {
  readonly description = 'Reads a case by its number.';
  readonly inputSchema = acceptingSchema<{ readonly number: number }>();
  readonly outputSchema = acceptingSchema<string>();
  readonly permissions = [WaldeCases.grant().read()];

  async handler({ number }: { readonly number: number }): Promise<string> {
    return (await this.cloud().case({ reference: number }).get().resolve()).unwrap().title;
  }
}

// 11. A client with more grants or capabilities goes where a helper expects fewer (#1880), and never the other way.
const CasesRead = WaldeCases.grant().read();
const CasesReadWrite = WaldeCases.grant().read().write();
const CasesWrite = WaldeCases.grant().write();
const CasesAll = WaldeCases.grant().read().write().manage().runs().delete();
const NotesRead = NotesStore.grant().read();

declare const wide: WaldeCloud<[typeof CasesAll, typeof NotesRead]>;
declare const split: WaldeCloud<[typeof CasesRead, typeof CasesWrite]>;
declare const readOnly: WaldeCloud<[typeof CasesRead]>;
declare const notesOnly: WaldeCloud<[typeof NotesRead]>;

async function titleOf(cloud: WaldeCloud<[typeof CasesRead]>, reference: number): Promise<string> {
  return (await cloud.case({ reference }).get().resolve()).unwrap().title;
}
void titleOf(wide, 7);
void titleOf(split, 7);
const toReadWrite: WaldeCloud<[typeof CasesReadWrite]> = wide;
const toMerged: WaldeCloud<[typeof CasesReadWrite]> = split;
const toNotes: WaldeCloud<[typeof NotesRead]> = wide;
const toNone: WaldeCloud<[]> = wide;
// @ts-expect-error -- write is not granted on cases
const missingWrite: WaldeCloud<[typeof CasesReadWrite]> = readOnly;
// @ts-expect-error -- cases are not granted at all
const missingCases: WaldeCloud<[typeof CasesRead]> = notesOnly;
// @ts-expect-error -- a helper refuses a client without its grant
void titleOf(notesOnly, 7);

void [
  MyRequests, AddComment, ReadsCases, WritesCases, ManagesCases, DeletesCases, MaybeSignedIn, requesterOf, TouchesNoCases, FindCase,
  toReadWrite, toMerged, toNotes, toNone, missingWrite, missingCases,
];
