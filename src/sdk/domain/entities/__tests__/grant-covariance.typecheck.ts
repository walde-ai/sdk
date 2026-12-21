/**
 * Compile-time pins of `WaldeCloud` assignability between two declared
 * clients (issue #1880): a client typed with more grants, or with more
 * capabilities on one resource, is assignable to a client typed with fewer,
 * whatever the order of the grant list; a client missing a grant or a
 * capability the target names is refused. Covers every grant kind, because
 * each one returns a nested capability-typed surface.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`) and
 * never executed.
 */
import { WaldeApi } from '../api';
import { WaldeChartOfAccounts } from '../chart-of-accounts';
import { WaldeFiles } from '../files';
import { WaldeLedger } from '../ledger';
import { WaldeStore } from '../store';
import { WaldeUserPool } from '../user-pool';
import type { WaldeCloud, WaldeGrantedCloud } from '../grant/walde-cloud-types';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class EntriesStore extends WaldeStore {
  static readonly partitionKey = 'entryId';
}

class LinesStore extends WaldeStore {
  static readonly partitionKey = 'lineId';
}

class Personal extends WaldeChartOfAccounts {}

class Journal extends WaldeLedger {}

class Receipts extends WaldeFiles {
  static readonly accept = ['application/pdf'];
  static readonly kindOfReceipt = 'receipt';
}

class Members extends WaldeUserPool {}

const EntriesRead = EntriesStore.grant().read();
const EntriesWrite = EntriesStore.grant().read().write();
const EntriesWriteOnly = EntriesStore.grant().write();
const LinesRead = LinesStore.grant().read();
const ChartRead = Personal.grant().read();
const ChartManage = Personal.grant().read().manage();
const JournalRead = Journal.grant().read();
const JournalPost = Journal.grant().read().post();
const ReceiptsRead = Receipts.grant().read();
const ReceiptsWrite = Receipts.grant().read().write();
const MembersRead = Members.grant().read();
const MembersInvite = Members.grant().read().invite();
const PROJECTION_READ = [EntriesRead, LinesRead] as const;

type Wide = WaldeCloud<
  [typeof ChartManage, typeof JournalPost, typeof EntriesWrite, typeof LinesRead, typeof ReceiptsWrite, typeof MembersInvite]
>;
declare const wide: Wide;

// 1. Wider to narrower: each single grant, each capability subset, and a const tuple.
const toChartRead: WaldeCloud<[typeof ChartRead]> = wide;
const toChartManage: WaldeCloud<[typeof ChartManage]> = wide;
const toJournalRead: WaldeCloud<[typeof JournalRead]> = wide;
const toJournalPost: WaldeCloud<[typeof JournalPost]> = wide;
const toEntriesRead: WaldeCloud<[typeof EntriesRead]> = wide;
const toEntriesWriteOnly: WaldeCloud<[typeof EntriesWriteOnly]> = wide;
const toReceiptsRead: WaldeCloud<[typeof ReceiptsRead]> = wide;
const toMembersRead: WaldeCloud<[typeof MembersRead]> = wide;
const toProjection: WaldeCloud<typeof PROJECTION_READ> = wide;
const toTwo: WaldeCloud<[typeof JournalRead, typeof ChartRead]> = wide;
const toNone: WaldeCloud<[]> = wide;

// 2. Order independence: the same grants in another order are the same client.
declare const entriesThenLines: WaldeCloud<[typeof EntriesRead, typeof LinesRead]>;
const linesThenEntries: WaldeCloud<[typeof LinesRead, typeof EntriesRead]> = entriesThenLines;
const entriesAlone: WaldeCloud<[typeof EntriesRead]> = entriesThenLines;
const linesAlone: WaldeCloud<[typeof LinesRead]> = entriesThenLines;

// 3. Capabilities split over two entries satisfy one entry granting both.
declare const splitGrants: WaldeCloud<[typeof EntriesRead, typeof EntriesWriteOnly]>;
const mergedGrant: WaldeCloud<[typeof EntriesWrite]> = splitGrants;

// 4. A helper that takes a narrower client accepts the wider one, and still type-checks its calls.
function readEntries(cloud: WaldeCloud<[typeof EntriesRead]>): void {
  void cloud.store(EntriesStore).scan().resolve();
}
function listAccounts(cloud: WaldeCloud<[typeof ChartRead]>): void {
  void cloud.chart(Personal).book('personal').list().resolve();
}
function readBalance(cloud: WaldeCloud<[typeof JournalRead]>): void {
  void cloud.ledger(Journal).book('personal').balance({ account: '1000' }).resolve();
}
readEntries(wide);
listAccounts(wide);
readBalance(wide);
readEntries(entriesThenLines);

// 5. The handler client (`this.cloud()`) flows into a declared client and on to a narrower one.
class ComposeApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ChartManage, JournalPost, EntriesWrite, LinesRead];

  async handler(): Promise<void> {
    const root: WaldeCloud<[typeof ChartManage, typeof JournalPost, typeof EntriesWrite, typeof LinesRead]> = this.cloud();
    listAccounts(root);
    readBalance(root);
    readEntries(root);
    const projection: WaldeCloud<typeof PROJECTION_READ> = root;
    void projection;
  }
}

// 6. Narrower to wider is refused: a missing grant or a missing capability.
declare const entriesOnly: WaldeCloud<[typeof EntriesRead]>;
declare const chartReadOnly: WaldeCloud<[typeof ChartRead]>;
declare const journalReadOnly: WaldeCloud<[typeof JournalRead]>;
declare const receiptsReadOnly: WaldeCloud<[typeof ReceiptsRead]>;
declare const membersReadOnly: WaldeCloud<[typeof MembersRead]>;
declare const noGrants: WaldeCloud<[]>;
// @ts-expect-error -- LinesStore is not granted
const missingStore: WaldeCloud<[typeof EntriesRead, typeof LinesRead]> = entriesOnly;
// @ts-expect-error -- write is not granted on EntriesStore
const missingWrite: WaldeCloud<[typeof EntriesWrite]> = entriesOnly;
// @ts-expect-error -- a different store
const otherStore: WaldeCloud<[typeof LinesRead]> = entriesOnly;
// @ts-expect-error -- manage is not granted on Personal
const missingManage: WaldeCloud<[typeof ChartManage]> = chartReadOnly;
// @ts-expect-error -- post is not granted on Journal
const missingPost: WaldeCloud<[typeof JournalPost]> = journalReadOnly;
// @ts-expect-error -- write is not granted on Receipts
const missingFilesWrite: WaldeCloud<[typeof ReceiptsWrite]> = receiptsReadOnly;
// @ts-expect-error -- invite is not granted on Members
const missingInvite: WaldeCloud<[typeof MembersInvite]> = membersReadOnly;
// @ts-expect-error -- no grant at all
const fromNothing: WaldeCloud<[typeof EntriesRead]> = noGrants;
// @ts-expect-error -- the grant union form refuses the same way
const unionMissing: WaldeGrantedCloud<typeof EntriesRead | typeof LinesRead> = entriesOnly;
// @ts-expect-error -- a helper refuses a client without its grant
readEntries(chartReadOnly);
// @ts-expect-error -- a helper refuses a client with read but not the required capability set
listAccounts(journalReadOnly);

void [
  toChartRead, toChartManage, toJournalRead, toJournalPost, toEntriesRead, toEntriesWriteOnly, toReceiptsRead,
  toMembersRead, toProjection, toTwo, toNone, linesThenEntries, entriesAlone, linesAlone, mergedGrant,
  missingStore, missingWrite, otherStore, missingManage, missingPost, missingFilesWrite, missingInvite,
  fromNothing, unionMissing,
];
void ComposeApi;
