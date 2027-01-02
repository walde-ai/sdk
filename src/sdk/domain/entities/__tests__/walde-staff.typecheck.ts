/**
 * Compile-time pins of notifications to Walde's staff (issue #2486): a chain
 * without the grant does not compile, and a notification names no recipient.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import type { ScheduleTriggerSource, SentStaffNotification, WaldeCloud } from '@/node';
import { WaldeCases, WaldeInput, WaldeSchedule, WaldeStaff, WaldeTask, WaldeTrigger } from '@/node';

export class CheckImport extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.every(1).days())];
  readonly permissions = [WaldeCases.grant().runs(), WaldeStaff.grant().notify()] as const;

  async handler(): Promise<void> {
    const staff = this.cloud().waldeStaff();
    const sent: Result<SentStaffNotification, WaldeError> = await staff.notify({ title: 'Import stopped', body: 'One column is new.' }).resolve();
    const id: string = sent.unwrap().notificationId;
    void id;
    const started = (await this.cloud().cases().startExecution({ workflow: 'review', state: {}, requester: { external: 'ada@example.com' } }).resolve()).unwrap();
    // The case of a started run fits as it is.
    await staff.notify({ title: 'Import stopped', body: 'One column is new.', case: started.case }).resolve();
    // @ts-expect-error a notification has a text
    staff.notify({ title: 'Import stopped' });
    // @ts-expect-error Walde decides who gets it
    staff.notify({ title: 'Import stopped', body: 'One column is new.', to: 'ada@example.com' });
    await report(this.cloud());
  }
}

/** A helper names the grant that it needs. */
async function report(cloud: WaldeCloud<[ReturnType<ReturnType<typeof WaldeStaff.grant>['notify']>]>): Promise<void> {
  await cloud.waldeStaff().notify({ title: 'Import stopped', body: 'One column is new.' }).resolve();
}

export class ForgottenGrant extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.every(1).days())];
  readonly permissions = [WaldeCases.grant().read()] as const;

  async handler(): Promise<void> {
    // @ts-expect-error missing permission: add .grant().notify() for this walde-staff to readonly permissions
    this.cloud().waldeStaff().notify({ title: 'Import stopped', body: 'One column is new.' });
    // @ts-expect-error a helper that notifies needs the grant
    await report(this.cloud());
  }
}
