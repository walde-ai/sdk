import { Future, Result, err } from '@/std';
import { ScaffoldLedger } from '@/sdk/domain/interactors/workspace/scaffold-ledger';

export interface LedgerWorkspaceParams {
  /** The ledger's name, which is its file's name: `books`. */
  name: string;
  /** The chart the ledger posts against: `italian-gaap`. */
  chart: string;
  /** Absolute path to the project root (contains walde.json) */
  path: string;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.ledger({ name, chart, path })`;
 * `scaffold()` yields the terminal {@link ScaffoldLedgerFuture}.
 */
export class LedgerWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldLedger,
    private readonly params: LedgerWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldLedgerFuture {
    return new ScaffoldLedgerFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .ledger({ name, chart, path }).scaffold().resolve() to scaffold a ledger.');
  }
}

/**
 * Terminal future for scaffolding a ledger: resolves to `Result<void, string>`,
 * the error side naming the file that exists or the chart that does not.
 */
export class ScaffoldLedgerFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldLedger,
    private readonly params: LedgerWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    return await this.interactor.execute({ name: this.params.name, chart: this.params.chart, targetPath: this.params.path });
  }
}
