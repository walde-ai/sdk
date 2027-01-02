/**
 * Compile-time pins of the usage of runs (issue #2556): a chain without the
 * grant does not compile, and a read names no account.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import type { RunDayUsage, RunUsage, RunUsagePage, ScheduleTriggerSource, WaldeCloud } from '@/node';
import { WaldeCases, WaldeInput, WaldeSchedule, WaldeTask, WaldeTrigger, WaldeUsage } from '@/node';

const DAY = { fromDt: '2026-12-28', toDt: '2026-12-28' } as const;

export class ReadUsage extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('evening', WaldeSchedule.daily().at('20:00').inTimeZone('UTC'))];
  readonly permissions = [WaldeCases.grant().read(), WaldeUsage.grant().read()] as const;

  async handler(): Promise<void> {
    const usage = this.cloud().usage();
    const page: Result<RunUsagePage, WaldeError> = await usage.runs({ ...DAY, projectId: 'p-1', agentSlug: 'tenant/support', limit: 1_000, cursor: '' }).resolve();
    const [first]: readonly RunDayUsage[] = page.unwrap().runs;
    const run: Result<RunUsage, WaldeError> = await usage.run(first?.runId ?? '').resolve();
    const tokens: number | undefined = run.unwrap().models[0]?.inputTokens;
    void tokens;
    // @ts-expect-error the sums of a whole run have no day
    void run.unwrap().day;
    // @ts-expect-error a range has an end
    usage.runs({ fromDt: '2026-12-28' });
    // @ts-expect-error Walde takes the account from the task
    usage.runs({ ...DAY, tenantId: 't-another00001' });
    await add(this.cloud());
  }
}

/** A helper names the grant that it needs. */
async function add(cloud: WaldeCloud<[ReturnType<ReturnType<typeof WaldeUsage.grant>['read']>]>): Promise<void> {
  await cloud.usage().runs(DAY).resolve();
}

export class ForgottenGrant extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('evening', WaldeSchedule.every(1).days())];
  readonly permissions = [WaldeCases.grant().read()] as const;

  async handler(): Promise<void> {
    // @ts-expect-error missing permission: add .grant().read() for this usage to readonly permissions
    this.cloud().usage().runs(DAY);
    // @ts-expect-error missing permission: add .grant().read() for this usage to readonly permissions
    this.cloud().usage().run('r-1');
    // @ts-expect-error a helper that reads usage needs the grant
    await add(this.cloud());
  }
}
