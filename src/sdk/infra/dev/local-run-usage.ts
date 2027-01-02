import { MOST_RUNS_OF_A_USAGE_PAGE, type RunUsage, type RunUsagePage, type RunUsageQuery, USAGE_DAYS_BEFORE_TODAY } from '@/sdk/domain/entities/run-usage';
import { WaldeRunUsageError } from '@/sdk/domain/errors';
import type { IRunUsageGateway, IRunUsageGatewayFactory } from '@/sdk/domain/ports/out/run-usage-gateway';

const DAY_MS = 86_400_000;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,25}$/;

export interface LocalRunUsageDependencies {
  readonly now: () => Date;
  readonly print: (line: string) => void;
}

/**
 * The usage of runs under `walde dev`. No agent of the platform runs on this
 * computer, so there is none. What the platform would refuse is refused here
 * too.
 */
export class LocalRunUsage implements IRunUsageGatewayFactory, IRunUsageGateway {
  constructor(private readonly dependencies: LocalRunUsageDependencies) {}

  create(): IRunUsageGateway {
    return this;
  }

  async runs({ fromDt, toDt, limit, cursor }: Required<RunUsageQuery>): Promise<RunUsagePage> {
    const { now, print } = this.dependencies;
    const [from, to] = [dayStartOf(fromDt), dayStartOf(toDt)];
    if (from > to) {
      throw invalid('fromDt must not be after toDt');
    }
    const today = Math.floor(now().getTime() / DAY_MS) * DAY_MS;
    if (to > today) {
      throw invalid('toDt must not be later than today (UTC)');
    }
    const earliest = today - USAGE_DAYS_BEFORE_TODAY * DAY_MS;
    if (from < earliest) {
      throw new WaldeRunUsageError('beyond-horizon', `fromDt must not be earlier than ${new Date(earliest).toISOString().slice(0, 10)}`);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > MOST_RUNS_OF_A_USAGE_PAGE) {
      throw invalid(`limit must be a whole number from 1 to ${MOST_RUNS_OF_A_USAGE_PAGE}`);
    }
    if (cursor !== '') {
      throw invalid('cursor must be the nextCursor of a page of the same range');
    }
    print(`[usage] no runs from ${fromDt} to ${toDt}: under walde dev, no agent uses the account`);
    return { fromDt, toDt, runs: [], nextCursor: '' };
  }

  async run(runId: string): Promise<RunUsage> {
    if (!RUN_ID.test(runId)) {
      throw invalid('the id of a run has 1 to 26 letters, digits, dots, dashes and underscores, and starts with a letter or a digit');
    }
    this.dependencies.print(`[usage] no run ${runId}: under walde dev, no agent uses the account`);
    throw new WaldeRunUsageError('run-not-found', 'this account has no such run');
  }
}

function dayStartOf(day: string): number {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00.000Z`) : Number.NaN;
  if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== day) {
    throw invalid('fromDt and toDt must be ISO dates (YYYY-MM-DD)');
  }
  return start;
}

function invalid(message: string): WaldeRunUsageError {
  return new WaldeRunUsageError('invalid-request', message);
}
