import type { RunUsage, RunUsagePage, RunUsageQuery } from '@/sdk/domain/entities/run-usage';

/** The invocation that reads, as the platform is told. */
export interface RunUsageInvocation {
  /** The name of the task whose code runs. */
  readonly task: string;
}

/**
 * The way to the usage of runs. It rejects with a `WaldeRunUsageError` for a
 * refusal, and with a `WaldeSystemError` when Walde does not answer.
 */
export interface IRunUsageGateway {
  runs(query: Required<RunUsageQuery>): Promise<RunUsagePage>;
  run(runId: string): Promise<RunUsage>;
}

export interface IRunUsageGatewayFactory {
  /** @throws WaldeUsageError where there is no way to the usage, such as outside a deployed task */
  create(invocation: RunUsageInvocation): IRunUsageGateway;
}
