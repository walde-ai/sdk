import { Result, err, ok } from '@/std';
import { WaldeChartError } from '@/sdk/domain/errors/walde-chart-error';
import { formatIssueList, plainIssues } from './input-issues';
import { ACCOUNT_PROPERTIES_MAX_BYTES } from './chart/account';
import type { WaldeChartOfAccounts, WaldeChartOfAccountsClass } from './chart-of-accounts';
import type { StoreTable } from './store-definition';
import type { WaldeStoreVersionClass } from './store-version';

/** The resource kind of a chart's table: `<siteId>-chart-<name>`. */
export const CHART_TABLE_RESOURCE_KIND = 'chart';

/** The version classes of a chart's properties, current first, or the `ANY` marker. */
export type ChartPropertiesVersions = readonly WaldeStoreVersionClass[] | typeof WaldeChartOfAccounts.ANY;

export interface ChartDefinitionParams {
  readonly chartClass: WaldeChartOfAccountsClass;
  readonly name: string;
  readonly terminationProtection: boolean;
  readonly versions: ChartPropertiesVersions;
}

/** Properties ready to store: the serialized object and the version that wrote it (`''` for `ANY`). */
export interface PreparedChartProperties {
  readonly value: Record<string, unknown>;
  readonly json: string;
  readonly version: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * `ChartDefinition`, the data a chart's declaration resolves to, built by the
 * `ChartDefinitionReader`. Beside the settings it carries the table the
 * engines receive and the two behaviours of the properties: `prepareProperties`
 * validates an object against the current version and serializes it, and
 * `resolveProperties` turns a stored object into the current version through
 * the `upgrade` chain. The entity holds no AWS and no Node code.
 */
export class ChartDefinition {
  public readonly chartClass: WaldeChartOfAccountsClass;
  public readonly name: string;
  public readonly terminationProtection: boolean;
  public readonly versions: ChartPropertiesVersions;

  constructor(params: ChartDefinitionParams) {
    this.chartClass = params.chartClass;
    this.name = params.name;
    this.terminationProtection = params.terminationProtection;
    this.versions = params.versions;
  }

  /** The declared version classes, or null while the chart validates nothing. */
  get schemaVersions(): readonly WaldeStoreVersionClass[] | null {
    return Array.isArray(this.versions) ? this.versions : null;
  }

  /** The version new properties are written under: the current one, or `''` for `ANY`. */
  get currentVersion(): string {
    return this.schemaVersions?.[0]?.schemaVersion ?? '';
  }

  /** The chart's table, as the engine port takes it: keys `pk` and `sk`. */
  get table(): StoreTable {
    return {
      resourceKind: CHART_TABLE_RESOURCE_KIND,
      name: this.name,
      partitionKey: 'pk',
      sortKey: 'sk',
      indexes: [],
    };
  }

  /**
   * Validate properties against the current version and serialize them:
   * a plain JSON object, accepted by the current schema when the chart
   * declares one, of at most 256 KB as UTF-8 JSON.
   */
  prepareProperties(properties: unknown): Result<PreparedChartProperties, WaldeChartError> {
    if (!isPlainObject(properties)) {
      return err(new WaldeChartError(
        'invalid-account',
        `Chart "${this.name}" refused the properties: they must be a JSON object; received ${properties === null ? 'null' : Array.isArray(properties) ? 'an array' : typeof properties}.`,
        { chart: this.name, field: 'properties' },
      ));
    }
    let value: Record<string, unknown> = properties;
    const versions = this.schemaVersions;
    if (versions !== null) {
      const parsed = versions[0].schema.safeParse(properties);
      if (!parsed.success) {
        const issues = parsed.error?.issues ?? [];
        return err(new WaldeChartError(
          'properties-schema-mismatch',
          `Chart "${this.name}" refused the properties: the version "${versions[0].schemaVersion}" does not accept them: ${formatIssueList(issues)}.`,
          { chart: this.name, schemaVersion: versions[0].schemaVersion, issues: plainIssues(issues) },
        ));
      }
      value = parsed.data as Record<string, unknown>;
    }
    let json: string;
    try {
      json = JSON.stringify(value);
    } catch (error) {
      return err(new WaldeChartError(
        'invalid-account',
        `Chart "${this.name}" refused the properties: they do not serialize to JSON: ${error instanceof Error ? error.message : String(error)}.`,
        { chart: this.name, field: 'properties' },
      ));
    }
    const bytes = utf8ByteLength(json);
    if (bytes > ACCOUNT_PROPERTIES_MAX_BYTES) {
      return err(new WaldeChartError(
        'properties-too-large',
        `Chart "${this.name}" refused the properties: they take ${bytes} bytes as JSON, over the limit of ${ACCOUNT_PROPERTIES_MAX_BYTES}.`,
        { chart: this.name, bytes, maxBytes: ACCOUNT_PROPERTIES_MAX_BYTES },
      ));
    }
    return ok({ value, json, version: this.currentVersion });
  }

  /**
   * Turn stored properties into the current version: the version that wrote
   * them validates them, then each `upgrade` up to the current one runs.
   * Properties written while the chart declared no version (`''`) are tried
   * from the oldest version upward. A chart with `ANY` returns them as stored.
   */
  resolveProperties(stored: unknown, storedVersion: string, where: string): Result<Record<string, unknown>, WaldeChartError> {
    const versions = this.schemaVersions;
    if (versions === null) {
      return ok(isPlainObject(stored) ? stored : {});
    }
    const refuse = (message: string, details: Record<string, unknown> = {}): Result<Record<string, unknown>, WaldeChartError> => err(new WaldeChartError(
      'properties-schema-mismatch',
      `Chart "${this.name}" cannot read the properties of ${where}: ${message}`,
      { chart: this.name, ...details },
    ));

    let index: number;
    let document: unknown;
    if (storedVersion !== '') {
      index = versions.findIndex((version) => version.schemaVersion === storedVersion);
      if (index === -1) {
        return refuse(`they were written by the version "${storedVersion}", which the chart no longer declares.`, { schemaVersion: storedVersion });
      }
      const parsed = versions[index].schema.safeParse(stored);
      if (!parsed.success) {
        const issues = parsed.error?.issues ?? [];
        return refuse(`they do not match their version "${storedVersion}": ${formatIssueList(issues)}.`, { schemaVersion: storedVersion, issues: plainIssues(issues) });
      }
      document = parsed.data;
    } else {
      index = -1;
      for (let candidate = versions.length - 1; candidate >= 0; candidate -= 1) {
        const parsed = versions[candidate].schema.safeParse(stored);
        if (parsed.success) {
          index = candidate;
          document = parsed.data;
          break;
        }
      }
      if (index === -1) {
        return refuse('they carry no version, and none of the declared versions accepts them.');
      }
    }

    for (let current = index; current > 0; current -= 1) {
      const version = versions[current];
      const upgrade = (version as unknown as { upgrade: (document: unknown) => unknown }).upgrade;
      try {
        document = upgrade(document);
      } catch (error) {
        return refuse(`the upgrade of the version "${version.schemaVersion}" threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}.`, { schemaVersion: version.schemaVersion });
      }
    }
    return ok(isPlainObject(document) ? document : {});
  }
}
