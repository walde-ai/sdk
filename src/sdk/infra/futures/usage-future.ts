import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import type { RunUsage, RunUsagePage, RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import { UsageBreakdown, UsageBreakdownInput, UsageSummary } from '@/sdk/domain/entities/usage';
import { UsageRepository } from '@/sdk/domain/ports/out/usage-repository';

/**
 * The usage subject (spec issues/2026-11-14-plan-included-usage):
 * `waldeAdmin.usage().summary()` answers the wallet state of the current
 * billing period, `waldeAdmin.usage().breakdown({ fromDt, toDt })` the
 * statement of a day range, and `runs(...)` and `run(id)` what the runs of
 * agents used. All resolve through the `UsageRepository`
 * port, and none is mediated: usage is live wallet state, so the reads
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

  /** What each run used on each UTC day of a range, page by page. The runs of an agent for a day add up to its line in {@link breakdown}. */
  runs(query: RunUsageQuery): RunUsageFuture<RunUsagePage> {
    return new RunUsageFuture({ parent: this.parent, read: async () => await this.usageRepo.listRuns(query) });
  }

  /** What one run used from its start to its end, or until now. */
  run(runId: string): RunUsageFuture<RunUsage> {
    return new RunUsageFuture({ parent: this.parent, read: async () => await this.usageRepo.getRun(runId) });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('UsageFuture is not directly resolvable — call summary, breakdown, runs or run');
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

/** A read of the usage of runs. The refusal of the server answers as the `Err` string, which starts with its code. */
export class RunUsageFuture<TUsage> extends Future<TUsage, WaldeAdmin> {
  constructor(private readonly input: { readonly parent: WaldeAdmin; readonly read: () => Promise<TUsage> }) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<TUsage, string>> {
    try {
      return ok(await this.input.read());
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
