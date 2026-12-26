import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { ConnectorUse } from './connector-use';
import {
  type EnvironmentDeclarationEntry,
  type WaldeEnvironmentValues,
  readRuntimeEnvironmentEntries,
} from './environment';
import { resolveEnvironmentValues } from './environment-values';
import type { ITaskLogger, TaskContext, TaskExecution } from './task-context';
import type { WaldeInputSchema } from './task-input';
import type { ConnectorCallRun, ConnectorCallTriggerSource } from './task-invocation';
import type { WaldeTaskRuntime } from './task-runtime-declaration';

const EMPTY_ENVIRONMENT: Readonly<Record<never, EnvironmentDeclarationEntry>> = Object.freeze({});

/**
 * The brand of a value `this.tool()` returned. The symbol is registered
 * globally: a project's bundle and the CLI may each carry their own copy of
 * the SDK.
 */
const CONNECTOR_TOOL_BRAND: unique symbol = Symbol.for('walde.connector.tool');

/** The run a tool's handler works for: `id`, `agent`, `profile` and `callKey`. */
export type ConnectorRun = ConnectorCallRun;

/** What a tool's handler reads while it runs. */
export interface ConnectorToolContext {
  readonly execution: TaskExecution;
  readonly logger: ITaskLogger;
  readonly run: ConnectorRun;
}

/** What a developer writes for one tool, and passes to `this.tool()`. */
export interface WaldeConnectorToolDeclaration<TInput, TOutput> {
  /** What the tool does and when to call it, 1 to 4,000 characters. The model reads it. */
  readonly description: string;
  /** The schema of the input, a zod object. The model reads its JSON Schema. */
  readonly inputSchema: WaldeInputSchema<TInput>;
  /** The schema of the result, a zod object. A result that does not match it never leaves the tool. */
  readonly outputSchema: WaldeInputSchema<TOutput>;
  /** The Lambda the tool runs in, as on a task; one of its own with 512 MB and 30 seconds when left out. At most 780 seconds. */
  readonly runtime?: WaldeTaskRuntime;
  /**
   * `true` for a tool that must not run twice in one step, such as a refund. A step that calls it again, also in a new
   * attempt and with other arguments, gets the outcome of the first call. It has no effect in a chat.
   */
  readonly oncePerStep?: boolean;
  /** `true` for a tool that changes nothing outside, such as a list of prices. It runs at every call. Not together with `oncePerStep`. */
  readonly readOnly?: boolean;
  /** Runs once per call, with the input `inputSchema` parsed. */
  readonly handler: (input: TInput) => Promise<TOutput>;
}

/** One tool of a connector, as `this.tool()` returns it: frozen, with the types of both schemas. */
export interface WaldeConnectorTool<TInput, TOutput> extends WaldeConnectorToolDeclaration<TInput, TOutput> {
  readonly [CONNECTOR_TOOL_BRAND]: true;
}

/** A tool of any input and output, as code that handles every tool accepts it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WaldeAnyConnectorTool = WaldeConnectorTool<any, any>;

/** The values of the environment of each connector that runs, set before its handler starts. */
const valuesByConnector = new WeakMap<WaldeConnector, Readonly<Record<string, unknown>>>();

/** The values `loadConnectorEnvironment` resolved, and the text of each secret that has one. */
export interface LoadedConnectorEnvironment {
  readonly values: Readonly<Record<string, unknown>>;
  /** Name and value of each declared secret with a value. */
  readonly secrets: ReadonlyArray<{ readonly name: string; readonly value: string }>;
}

/**
 * Resolves the environment a connector declares and gives it to `this.env()`.
 * The runtime calls it before the handler. Throws `WaldeConfigurationError`
 * for a required entry without a value.
 */
export async function loadConnectorEnvironment(connector: WaldeConnector, source: IConfigurationSource): Promise<LoadedConnectorEnvironment> {
  const entries = readRuntimeEnvironmentEntries(connector);
  const secretNames = entries.filter((entry) => entry.declaration.kind === 'secret').map((entry) => entry.name);
  if (secretNames.length > 0) {
    await source.loadSiteKeys();
  }
  const { name } = connector.constructor;
  const values = Object.freeze(resolveEnvironmentValues({ entries, source, label: `Connector ${name}`, owner: { connector: name } }));
  valuesByConnector.set(connector, values);
  const secrets = secretNames.flatMap((secretName) => {
    const value = source.readSecret(secretName);
    return value.isSome() ? [{ name: secretName, value: value.value }] : [];
  });
  return { values, secrets };
}

/**
 * The abstract base class of a connector: the class a developer writes to
 * reach one external service. It names the service's key in `environment` and
 * lists in `tools` the operations an agent may be given.
 *
 * A connector is one file of `dev/cloud/src/connectors`, beside a folder of
 * the same name that holds its instructions in `SKILL.md`. Each tool deploys
 * as a task of its own that only the platform starts, and only those tasks
 * can read the connector's secrets.
 *
 * It is not a `WaldeTask`: it has no trigger, no `auth`, no `permissions` and
 * no `cloud()`, because its tools reach the external service and nothing of
 * the site. The class is browser-safe, as `WaldeTask` is.
 */
export abstract class WaldeConnector {
  /** The variables and secrets the tools read. A secret belongs to this connector alone. */
  readonly environment: Readonly<Record<never, EnvironmentDeclarationEntry>> = EMPTY_ENVIRONMENT;

  /** The operations, by a key in camel case, each created with `this.tool()`. */
  abstract readonly tools: Readonly<Record<string, WaldeAnyConnectorTool>>;

  /**
   * Starts the list of the tools that an agent or a step allows, for its
   * member `connectors`. The list is empty until `allow` adds a tool to it.
   *
   * A class may define its own `use()` with one optional parameter, in this
   * same form, and pass its value to `ConnectorUse` as the options.
   */
  static use<TConnector extends WaldeConnector>(this: WaldeConnectorClass<TConnector>): ConnectorUse<TConnector> {
    return new ConnectorUse<TConnector>(this, undefined);
  }

  /** Declares one tool. */
  protected tool<TInput, TOutput>(declaration: WaldeConnectorToolDeclaration<TInput, TOutput>): WaldeConnectorTool<TInput, TOutput> {
    return Object.freeze({ ...declaration, [CONNECTOR_TOOL_BRAND]: true as const });
  }

  /** The values of the declared `environment`. Calling it outside a handler throws. */
  protected env(): WaldeEnvironmentValues<this['environment']> {
    this.activeContext('this.env()');
    const values = valuesByConnector.get(this);
    if (values === undefined) {
      throw this.outsideACall('this.env()');
    }
    return values as unknown as WaldeEnvironmentValues<this['environment']>;
  }

  /** The execution, the logger and the run of the call in progress. Reading it outside a handler throws. */
  protected get context(): ConnectorToolContext {
    const { execution, logger, event } = this.activeContext('this.context');
    return Object.freeze({ execution, logger, run: event.source.run });
  }

  private activeContext(member: string): TaskContext<ConnectorCallTriggerSource> {
    const current = getActiveTaskContextProvider().current() as TaskContext<ConnectorCallTriggerSource> | undefined;
    if (current === undefined || current.event.source.kind !== 'connector-call') {
      throw this.outsideACall(member);
    }
    return current;
  }

  private outsideACall(member: string): WaldeConfigurationError {
    const { name } = this.constructor;
    return new WaldeConfigurationError(
      `Connector ${name} read ${member} outside of a call. It exists only while the runtime runs a tool's handler(input).`,
      { connector: name },
    );
  }
}

/** The class of a concrete connector, which the platform creates without arguments. */
export type WaldeConnectorClass<TConnector extends WaldeConnector = WaldeConnector> = new () => TConnector;

/** Whether a value is a class that extends `WaldeConnector`. */
export function isWaldeConnectorClass(value: unknown): value is WaldeConnectorClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeConnector;
}

/** Whether a value is a tool that `this.tool()` returned. */
export function isWaldeConnectorTool(value: unknown): value is WaldeAnyConnectorTool {
  return typeof value === 'object' && value !== null
    && (value as { [CONNECTOR_TOOL_BRAND]?: unknown })[CONNECTOR_TOOL_BRAND] === true;
}
