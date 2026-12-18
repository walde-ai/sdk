import { Future, Result, err } from '@/std';
import { ScaffoldChart } from '@/sdk/domain/interactors/workspace/scaffold-chart';

export interface ChartWorkspaceParams {
  /** The chart's name, which is its file's name: `italian-gaap`. */
  name: string;
  /** Absolute path to the project root (contains walde.json) */
  path: string;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.chart({ name, path })`;
 * `scaffold()` yields the terminal {@link ScaffoldChartFuture}.
 */
export class ChartWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldChart,
    private readonly params: ChartWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldChartFuture {
    return new ScaffoldChartFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .chart({ name, path }).scaffold().resolve() to scaffold a chart.');
  }
}

/**
 * Terminal future for scaffolding a chart: resolves to `Result<void, string>`,
 * the error side naming the file when it exists.
 */
export class ScaffoldChartFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldChart,
    private readonly params: ChartWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}
