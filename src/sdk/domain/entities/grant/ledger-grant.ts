import { WaldeGrant } from './walde-grant';
import type { WaldeGrantKind } from './grant-kinds';
import type { WaldeLedgerClass } from '../ledger';
import { LedgerDefinitionReader, isWaldeLedgerClass } from '../ledger-definition-reader';

/** The grant kind string for ledgers. */
export const LEDGER_GRANT_KIND_NAME = 'ledger' as const;

/**
 * The capabilities a ledger grant offers: `read` (`entries().get()`,
 * `entries().list()`, `books().list()`, `balance`, `balances`,
 * `trialBalance`, `lines`) and `post` (`entries().post()`,
 * `entries().reverse()`).
 */
export type WaldeLedgerCapability = 'read' | 'post';

/** The canonical order of ledger capabilities: `read`, then `post`. */
export const LEDGER_CAPABILITIES: readonly WaldeLedgerCapability[] = Object.freeze(['read', 'post']);

function canonicalLedgerCapabilities<TCapability extends WaldeLedgerCapability>(
  capabilities: readonly TCapability[],
): TCapability[] {
  return LEDGER_CAPABILITIES.filter((capability): capability is TCapability =>
    capabilities.includes(capability as TCapability),
  );
}

/**
 * A frozen grant over a `WaldeLedger` subclass, built through
 * `<Ledger>.grant()` and extended with `.read()` and `.post()`.
 */
export class WaldeLedgerGrant<
  TLedgerClass extends WaldeLedgerClass,
  TCapability extends WaldeLedgerCapability,
> extends WaldeGrant<typeof LEDGER_GRANT_KIND_NAME, TLedgerClass, TCapability> {
  constructor(resource: TLedgerClass, capabilities: readonly TCapability[]) {
    super(LEDGER_GRANT_KIND_NAME, resource, canonicalLedgerCapabilities(capabilities));
    Object.freeze(this);
  }

  read(): WaldeLedgerGrant<TLedgerClass, TCapability | 'read'> {
    return new WaldeLedgerGrant<TLedgerClass, TCapability | 'read'>(this.resource, [...this.capabilities, 'read']);
  }

  post(): WaldeLedgerGrant<TLedgerClass, TCapability | 'post'> {
    return new WaldeLedgerGrant<TLedgerClass, TCapability | 'post'>(this.resource, [...this.capabilities, 'post']);
  }
}

/** Registry entry for the `ledger` grant kind. */
export const LEDGER_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: LEDGER_GRANT_KIND_NAME,
  capabilities: LEDGER_CAPABILITIES,
  isResource: (value: unknown): boolean => isWaldeLedgerClass(value),
  resourceName: (resource: unknown): string => new LedgerDefinitionReader().fromClass(resource).name,
  noun: 'ledger',
});
