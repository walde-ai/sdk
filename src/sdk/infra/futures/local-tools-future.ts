import { Future, type Result, err, ok } from '@/std';

import type { ToolOutcomeDocument } from '@/sdk/domain/entities/tool-outcome';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import type { ILocalToolRunner, LocalToolRunRequest } from '@/sdk/domain/ports/out/local-tool-runner';
import { LOCAL_DEV_SERVER_PORT } from '@/sdk/infra/adapters/local-trigger-http-client';

/** What `localTools()` needs: the port `walde dev` serves on, 3001 unless the developer started it elsewhere. */
export interface LocalToolsParams {
  readonly port?: number;
}

/**
 * The local tool chain of the workspace, `localTools({ port })`:
 * `run({ toolName, data, person }).resolve()` runs one tool in the running
 * `walde dev`, against its local stores and files, with no agent and no
 * model. It is how `walde tool run` runs one from a terminal.
 */
export class LocalToolsFuture extends Future<LocalToolsFuture, never> {
  constructor(private readonly params: LocalToolsParams, private readonly runner: ILocalToolRunner) {
    super({ parent: undefined as never });
  }

  run(request: Omit<LocalToolRunRequest, 'port'>): LocalToolRunFuture {
    return new LocalToolRunFuture({ ...request, port: this.params.port ?? LOCAL_DEV_SERVER_PORT }, this.runner);
  }

  async resolve(): Promise<Result<LocalToolsFuture, never>> {
    return ok(this);
  }
}

/** The terminal future of `localTools().run(...)`: one call, one outcome. */
export class LocalToolRunFuture extends Future<ToolOutcomeDocument, WaldeError> {
  constructor(private readonly request: LocalToolRunRequest, private readonly runner: ILocalToolRunner) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ToolOutcomeDocument, WaldeError>> {
    try {
      return ok(await this.runner.run(this.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
