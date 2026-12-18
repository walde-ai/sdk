import { WaldeGrant } from './walde-grant';
import type { WaldeGrantKind } from './grant-kinds';
import type { WaldeChartOfAccountsClass } from '../chart-of-accounts';
import { ChartDefinitionReader, isWaldeChartClass } from '../chart-definition-reader';

/** The grant kind string for charts of accounts. */
export const CHART_GRANT_KIND_NAME = 'chart' as const;

/**
 * The capabilities a chart grant offers: `read` (`get` and `list` of
 * accounts) and `manage` (`create`, `rename`, `properties().set()`,
 * `properties().patch()`, `deactivate`, `reactivate`).
 */
export type WaldeChartCapability = 'read' | 'manage';

/** The canonical order of chart capabilities: `read`, then `manage`. */
export const CHART_CAPABILITIES: readonly WaldeChartCapability[] = Object.freeze(['read', 'manage']);

function canonicalChartCapabilities<TCapability extends WaldeChartCapability>(
  capabilities: readonly TCapability[],
): TCapability[] {
  return CHART_CAPABILITIES.filter((capability): capability is TCapability =>
    capabilities.includes(capability as TCapability),
  );
}

/**
 * A frozen grant over a `WaldeChartOfAccounts` subclass, built through
 * `<Chart>.grant()` and extended with `.read()` and `.manage()`.
 */
export class WaldeChartGrant<
  TChartClass extends WaldeChartOfAccountsClass,
  TCapability extends WaldeChartCapability,
> extends WaldeGrant<typeof CHART_GRANT_KIND_NAME, TChartClass, TCapability> {
  constructor(resource: TChartClass, capabilities: readonly TCapability[]) {
    super(CHART_GRANT_KIND_NAME, resource, canonicalChartCapabilities(capabilities));
    Object.freeze(this);
  }

  read(): WaldeChartGrant<TChartClass, TCapability | 'read'> {
    return new WaldeChartGrant<TChartClass, TCapability | 'read'>(this.resource, [...this.capabilities, 'read']);
  }

  manage(): WaldeChartGrant<TChartClass, TCapability | 'manage'> {
    return new WaldeChartGrant<TChartClass, TCapability | 'manage'>(this.resource, [...this.capabilities, 'manage']);
  }
}

/** Registry entry for the `chart` grant kind. */
export const CHART_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: CHART_GRANT_KIND_NAME,
  capabilities: CHART_CAPABILITIES,
  isResource: (value: unknown): boolean => isWaldeChartClass(value),
  resourceName: (resource: unknown): string => new ChartDefinitionReader().fromClass(resource).name,
  noun: 'chart',
});
