import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { UsageBreakdown, UsageBreakdownInput, UsageSummary } from '@/sdk/domain/entities/usage';
import { UsageRepository } from '@/sdk/domain/ports/out/usage-repository';

/**
 * The usage subject (spec issues/2026-11-14-plan-included-usage):
 * `waldeAdmin.usage().summary()` answers the wallet state of the current
 * billing period, `waldeAdmin.usage().breakdown({ fromDt, toDt })` the
 * statement of a day range. Both resolve through the `UsageRepository`
 * port, and neither is mediated: usage is live wallet state, so the reads
 * always go to the network — no command descriptors, no service-worker
 * consultation. The future itself is pure navigation.
 */
export class UsageFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, usageRepo }: { parent: WaldeAdmin; usageRepo: UsageRepository }) {
    super({ parent });
    this.usageRepo = usageRepo;
  }

  private usageRepo: UsageRepository;

  summary(): UsageSummaryFuture {
    return new UsageSummaryFuture({ parent: this.parent, usageRepo: this.usageRepo });
  }

  breakdown(input: UsageBreakdownInput): UsageBreakdownFuture {
    return new UsageBreakdownFuture({ parent: this.parent, usageRepo: this.usageRepo, input });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('UsageFuture is not directly resolvable — call summary or breakdown');
  }
}

/** The wallet read: resolves to the `UsageSummary` of the current billing period. */
export class UsageSummaryFuture extends Future<UsageSummary, WaldeAdmin> {
  constructor({ parent, usageRepo }: { parent: WaldeAdmin; usageRepo: UsageRepository }) {
    super({ parent });
    this.usageRepo = usageRepo;
  }

  private usageRepo: UsageRepository;

  async resolve(): Promise<Result<UsageSummary, string>> {
    try {
      return ok(await this.usageRepo.getSummary());
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * The statement read: resolves to the `UsageBreakdown` of the requested
 * day range. The range is not validated here — it reaches the server
 * verbatim, and the server's refusal answers as the `Err` string.
 */
export class UsageBreakdownFuture extends Future<UsageBreakdown, WaldeAdmin> {
  constructor({ parent, usageRepo, input }: {
    parent: WaldeAdmin;
    usageRepo: UsageRepository;
    input: UsageBreakdownInput;
  }) {
    super({ parent });
    this.usageRepo = usageRepo;
    this.input = input;
  }

  private usageRepo: UsageRepository;
  private input: UsageBreakdownInput;

  async resolve(): Promise<Result<UsageBreakdown, string>> {
    try {
      return ok(await this.usageRepo.getBreakdown(this.input));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
