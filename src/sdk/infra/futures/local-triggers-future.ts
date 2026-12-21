import { Future, type Result, err, ok } from '@/std';

import type { TriggerRunDocument } from '@/sdk/domain/entities/trigger-run';
import { toWaldeError, type WaldeError } from '@/sdk/domain/errors';
import type { ILocalTriggerRunner, LocalTriggerRunRequest } from '@/sdk/domain/ports/out/local-trigger-runner';
import { LOCAL_DEV_SERVER_PORT } from '@/sdk/infra/adapters/local-trigger-http-client';

/** What `localTriggers()` needs: the port `walde dev` serves on, 3001 unless the developer started it elsewhere. */
export interface LocalTriggersParams {
  readonly port?: number;
}

/**
 * The local trigger chain of the workspace, `localTriggers({ port })`:
 * `run({ taskName, triggerId, data }).resolve()` delivers a trigger to the
 * running `walde dev`, which runs the Task the way a deployed queue record
 * would, and answers its outcome. Schedules never fire on a timer locally;
 * this chain, and the `walde task run` command over it, is how one runs.
 */
export class LocalTriggersFuture extends Future<LocalTriggersFuture, never> {
  constructor(private readonly params: LocalTriggersParams, private readonly runner: ILocalTriggerRunner) {
    super({ parent: undefined as never });
  }

  /** Delivers the trigger of the task; `data` replaces the schedule's static input when given. */
  run(request: Omit<LocalTriggerRunRequest, 'port'>): LocalTriggerRunFuture {
    return new LocalTriggerRunFuture({ ...request, port: this.params.port ?? LOCAL_DEV_SERVER_PORT }, this.runner);
  }

  async resolve(): Promise<Result<LocalTriggersFuture, never>> {
    return ok(this);
  }
}

/** The terminal future of `localTriggers().run(...)`: one delivery, one outcome document. */
export class LocalTriggerRunFuture extends Future<TriggerRunDocument, WaldeError> {
  constructor(private readonly request: LocalTriggerRunRequest, private readonly runner: ILocalTriggerRunner) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<TriggerRunDocument, WaldeError>> {
    try {
      return ok(await this.runner.run(this.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
