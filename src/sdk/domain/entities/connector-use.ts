import { WaldeConfigurationError } from '@/sdk/domain/errors';

import type { WaldeConnector, WaldeConnectorClass, WaldeConnectorTool } from './connector';
import { type DeclaredLimit, canonicalDeclaredLimits } from './declared-limit-rules';
import { type ParamLimits, isParamLimit, ruleOfLimit } from './param-limit';

/** The keys of a connector's tools, as `allow` takes them. */
export type ConnectorToolKey<TConnector extends WaldeConnector> = Extract<keyof TConnector['tools'], string>;

/** The limits that the input of one tool takes, one for each parameter at most. */
export type ConnectorToolLimits<TConnector extends WaldeConnector, TTool extends ConnectorToolKey<TConnector>> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TConnector['tools'][TTool] extends WaldeConnectorTool<infer TInput, any> ? ParamLimits<TInput> : never;

/** One tool that a use allows, by its key. */
export interface AllowedTool {
  readonly tool: string;
  /** What the arguments of a call are held to, by parameter. Empty when every call that matches the tool's schema is allowed. */
  readonly limits: readonly DeclaredLimit[];
}

/** One tool of a connector that the runs of an agent may call, under the name the connector's file gives it. */
export interface ConnectorEntry extends AllowedTool {
  readonly connector: string;
}

/**
 * The tools of one connector that an agent or a step allows, as
 * `Stripe.use().allow('listPrices')` builds it. It allows nothing by itself,
 * and it never changes, so a list can be shared as a constant.
 *
 * `options` is what a connector class with a `use()` of its own took there.
 */
export class ConnectorUse<TConnector extends WaldeConnector = WaldeConnector, TOptions = unknown> {
  readonly allowed: readonly AllowedTool[];

  constructor(
    readonly connectorClass: WaldeConnectorClass<TConnector>,
    readonly options: TOptions,
    allowed: readonly AllowedTool[] = [],
  ) {
    this.allowed = Object.freeze([...allowed]);
    Object.freeze(this);
  }

  /**
   * The same list with one tool more, with any arguments or within limits.
   * Several entries for one tool are alternatives: a call passes when one of
   * them accepts it as a whole.
   */
  allow<TTool extends ConnectorToolKey<TConnector>>(tool: TTool, ...given: readonly [limits?: ConnectorToolLimits<TConnector, TTool>]): ConnectorUse<TConnector, TOptions> {
    const limits = given.length === 0 ? [] : this.limitsOf(tool, given);
    return new ConnectorUse(this.connectorClass, this.options, [...this.allowed, Object.freeze({ tool, limits: Object.freeze(limits) })]);
  }

  /** An argument that names no limit is refused: dropped, it would allow every call. */
  private limitsOf(tool: string, given: readonly unknown[]): readonly DeclaredLimit[] {
    const { name } = this.connectorClass;
    const refusal = (rule: string): WaldeConfigurationError => (
      new WaldeConfigurationError(`allow('${tool}', ...) of the connector class ${name} ${rule}`, { connector: name, tool })
    );
    const [limits] = given;
    if (given.length > 1 || typeof limits !== 'object' || limits === null || Array.isArray(limits)) {
      throw refusal('takes one object of limits as its second argument, such as { amount: WaldeParam.range({ min: 1, max: 500 }) }.');
    }
    const entries = Object.entries(limits as Readonly<Record<string, unknown>>);
    if (entries.length === 0) {
      throw refusal('has limits that name no parameter. Leave them out to allow every call.');
    }
    return canonicalDeclaredLimits(entries.map(([parameter, limit]): DeclaredLimit => {
      if (!isParamLimit(limit)) {
        throw refusal(`has a limit on "${parameter}" that is none of WaldeParam.`);
      }
      return { parameter, ...ruleOfLimit(limit) };
    }));
  }
}
