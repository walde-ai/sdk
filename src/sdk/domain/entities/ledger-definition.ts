import type { ChartDefinition } from './chart-definition';
import type { WaldeLedgerClass } from './ledger';
import type { StoreTable } from './store-definition';

/** The resource kind of a ledger's two tables: `<siteId>-ledger-<name>-journal` and `-balances`. */
export const LEDGER_TABLE_RESOURCE_KIND = 'ledger';

export interface LedgerDefinitionParams {
  readonly ledgerClass: WaldeLedgerClass;
  readonly name: string;
  readonly chart: ChartDefinition;
  readonly terminationProtection: boolean;
}

function ledgerTable(name: string): StoreTable {
  return { resourceKind: LEDGER_TABLE_RESOURCE_KIND, name, partitionKey: 'pk', sortKey: 'sk', indexes: [] };
}

/**
 * `LedgerDefinition`, the data a ledger's declaration resolves to, built by
 * the `LedgerDefinitionReader`: its class, its name, the definition of its
 * chart, its termination protection, and the three tables its operations go
 * through — the journal, the balances, and the chart's table. A ledger has
 * no engine of its own: the store engines receive these tables, and the
 * resource kind `ledger` with the names `<name>-journal` and
 * `<name>-balances` gives `<siteId>-ledger-<name>-journal` in AWS and
 * `<root>/.ledger/<name>-journal` under `walde dev`.
 */
export class LedgerDefinition {
  public readonly ledgerClass: WaldeLedgerClass;
  public readonly name: string;
  public readonly chart: ChartDefinition;
  public readonly terminationProtection: boolean;

  constructor(params: LedgerDefinitionParams) {
    this.ledgerClass = params.ledgerClass;
    this.name = params.name;
    this.chart = params.chart;
    this.terminationProtection = params.terminationProtection;
  }

  /** The journal: entries, day-bucket rows, line items and the book items. */
  get journalTable(): StoreTable {
    return ledgerTable(`${this.name}-journal`);
  }

  /** The balances: one item per posted account of each book. */
  get balancesTable(): StoreTable {
    return ledgerTable(`${this.name}-balances`);
  }

  /** The chart's table, where a post checks every account. */
  get chartTable(): StoreTable {
    return this.chart.table;
  }

  /** The three tables, as the transaction builders take them. */
  get tables(): LedgerTables {
    return { journal: this.journalTable, balances: this.balancesTable, chart: this.chartTable };
  }
}

/** The tables of one ledger's operations. */
export interface LedgerTables {
  readonly journal: StoreTable;
  readonly balances: StoreTable;
  readonly chart: StoreTable;
}
