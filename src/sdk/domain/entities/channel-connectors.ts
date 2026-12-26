import type { WaldeRecipient } from './auth/walde-user';
import { type WaldeAnyConnectorTool, WaldeConnector, type WaldeConnectorClass } from './connector';
import { type AllowedTool, ConnectorUse } from './connector-use';
import type { WaldeDuration } from './walde-duration';

/** The one tool of each of these connectors. The agent calls it `message_user`. */
export const CHANNEL_CONNECTOR_TOOL = 'message';

const NO_TOOLS: Readonly<Record<string, WaldeAnyConnectorTool>> = Object.freeze({});

/** The one person that the agent may write to. */
export interface ChannelMessageLimits {
  readonly to: WaldeRecipient;
}

/** The tool `message` with the person it may write to. */
export interface AllowedMessage extends AllowedTool {
  readonly to: WaldeRecipient;
}

/** A channel over which the agent of a step can talk with one person. */
export type ConversationChannel = 'whatsapp' | 'telegram' | 'hub';

/**
 * A connector of the platform. It has no file in `connectors/`, no secret and
 * no `SKILL.md`: Walde sends the messages itself.
 */
export abstract class WaldeChannelConnector extends WaldeConnector {
  /** Empty, because no code of a project sends a message. */
  readonly tools = NO_TOOLS;
  abstract readonly channel: ConversationChannel;
}

/** What one of these connectors is used for: `WaldeHub.use().allow('message', { to })`. */
export class ChannelConnectorUse<TConnector extends WaldeConnector = WaldeConnector, TOptions = unknown> extends ConnectorUse<TConnector, TOptions> {
  declare readonly allowed: readonly AllowedMessage[];

  constructor(connectorClass: WaldeConnectorClass<TConnector>, options: TOptions, allowed: readonly AllowedMessage[] = []) {
    super(connectorClass, options, allowed);
  }

  /** Lets the agent write to one person, whom the model never chooses. */
  override allow(tool: typeof CHANNEL_CONNECTOR_TOOL, message: ChannelMessageLimits): ChannelConnectorUse<TConnector, TOptions>;
  /** No call has this form. It lets a list hold these uses beside those of the project's connectors. */
  override allow(tool: never, ...given: never[]): never;
  override allow(tool: typeof CHANNEL_CONNECTOR_TOOL, message?: ChannelMessageLimits): ChannelConnectorUse<TConnector, TOptions> {
    // The push says what is wrong with a call that the compiler did not check.
    const to = message?.to as WaldeRecipient;
    return new ChannelConnectorUse(this.connectorClass, this.options, [...this.allowed, Object.freeze({ tool, limits: Object.freeze([]), to })]);
  }
}

export interface WaldeWhatsAppUseOptions {
  /**
   * How long the container of the agent stays up while the agent waits for an
   * answer, from `0s` to `2h`; `30m` when left out. A longer time makes a
   * quick answer immediate and costs the price of the container meanwhile.
   */
  readonly warmFor?: WaldeDuration;
}

/** Lets the agent of a step talk with one person on WhatsApp. */
export class WaldeWhatsApp extends WaldeChannelConnector {
  readonly channel = 'whatsapp';

  static use<TConnector extends WaldeConnector>(this: WaldeConnectorClass<TConnector>, options?: WaldeWhatsAppUseOptions): ChannelConnectorUse<TConnector, WaldeWhatsAppUseOptions | undefined> {
    return new ChannelConnectorUse(this, options);
  }
}

/** Lets the agent of a step talk with one person on Telegram. */
export class WaldeTelegram extends WaldeChannelConnector {
  readonly channel = 'telegram';

  static use<TConnector extends WaldeConnector>(this: WaldeConnectorClass<TConnector>): ChannelConnectorUse<TConnector, undefined> {
    return new ChannelConnectorUse(this, undefined);
  }
}

/** Lets the agent of a step talk with one person in the Inbox of the hub. */
export class WaldeHub extends WaldeChannelConnector {
  readonly channel = 'hub';

  static use<TConnector extends WaldeConnector>(this: WaldeConnectorClass<TConnector>): ChannelConnectorUse<TConnector, undefined> {
    return new ChannelConnectorUse(this, undefined);
  }
}
