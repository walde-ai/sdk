import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import { LEDGER_BALANCES_MAX, invalidRequest, validateAccountCode, validateBookId } from '@/sdk/domain/entities/ledger/ledger-entry';
import { balanceItemKey } from '@/sdk/domain/entities/ledger/ledger-items';
import type { WaldeLedgerBalance } from '@/sdk/domain/entities/ledger/signed-balance';
import {
  attempt,
  balanceFromItem,
  collect,
  mapLimited,
  readAccountFacts,
  resolveLedgerEngines,
  unknownAccount,
  zeroBalance,
  type LedgerEngines,
  type LedgerOperationDependencies,
} from './ledger-operation';

export interface ReadLedgerBalancesInput {
  definition: LedgerDefinition;
  book: string;
  accounts: unknown;
}

async function readBalance(engines: LedgerEngines, definition: LedgerDefinition, book: string, account: string): Promise<Result<WaldeLedgerBalance, WaldeError>> {
  const item = await engines.balances.get(balanceItemKey(book, account), { consistent: true });
  if (item.isErr()) {
    return err(item.unwrapErr());
  }
  if (item.value.isSome()) {
    return ok(balanceFromItem(account, item.value.value));
  }
  const facts = await readAccountFacts(engines.chart, book, account);
  if (facts.isErr()) {
    return err(facts.unwrapErr());
  }
  return facts.value.isSome() ? ok(zeroBalance(account, facts.value.value)) : err(unknownAccount(definition, book, account));
}

/**
 * `ReadLedgerBalances`: the balances of up to 100 accounts of a book, in
 * the order given, each read strongly. An account without a balance item
 * falls back to the chart's core item: zeros when the chart has it,
 * `unknown-account` when it does not. `balance({ account })` is the
 * one-account form.
 */
export class ReadLedgerBalances {
  constructor(private readonly dependencies: LedgerOperationDependencies) {}

  async execute(input: ReadLedgerBalancesInput): Promise<Result<WaldeLedgerBalance[], WaldeError>> {
    const validated = attempt(() => {
      const book = validateBookId(input.book);
      if (!Array.isArray(input.accounts) || input.accounts.length === 0 || input.accounts.length > LEDGER_BALANCES_MAX) {
        throw invalidRequest('accounts', `a list of 1 to ${LEDGER_BALANCES_MAX} account codes`, input.accounts);
      }
      const accounts = input.accounts.map((account, index) => validateAccountCode(account, `accounts[${index + 1}]`));
      return { book, accounts };
    });
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, accounts } = validated.unwrap();
    const resolved = await resolveLedgerEngines(this.dependencies, input.definition, 'read');
    if (resolved.isErr()) {
      return err(resolved.unwrapErr());
    }
    const engines = resolved.unwrap();
    return collect(await mapLimited(accounts, 10, (account) => readBalance(engines, input.definition, book, account)));
  }
}
