import { isDeepStrictEqual } from 'node:util';

import { type LoadedConnectorEnvironment, type WaldeAnyConnectorTool, type WaldeConnector, isWaldeConnectorTool, loadConnectorEnvironment } from '@/sdk/domain/entities/connector';
import { connectorToolLabelOf } from '@/sdk/domain/entities/connector-naming';
import { findSecretInText } from '@/sdk/domain/entities/find-secret-in-text';
import type { ITaskLogger, TaskKind } from '@/sdk/domain/entities/task-context';
import type { ConnectorCallTriggerSource, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { type IConfigurationSource, getActiveConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';

import { MAX_CONNECTOR_CALL_OUTPUT_BYTES } from './connector-call-contract';
import type { CheckedInput, CheckedOutput, ICheckedTask, InspectedError } from './task-runtime';

const WITHHELD_ERROR_MESSAGE = 'The error message was withheld because it contained a secret.';

export interface ConnectorToolTaskParams {
  readonly connector: WaldeConnector;
  /** The connector's name: its file's name. */
  readonly connectorName: string;
  readonly toolKey: string;
  /**
   * The SHA-256 of the tool's definition, instructions included. The bundle
   * holds it so that changed instructions change the code, which gives the
   * tool a new version.
   */
  readonly definitionHash: string;
  /** Where the values of the environment come from; the active source of the process when omitted. */
  readonly configurationSource?: IConfigurationSource;
}

/**
 * One tool of a connector as the task runtime runs it: the members the
 * runtime reads from a task, taken from the connector and the tool, and the
 * checks of what the handler returns or throws.
 */
export class ConnectorToolTask implements ICheckedTask {
  readonly taskKind: TaskKind = 'connector-tool';
  /** The one trigger it accepts, which no factory creates. */
  readonly triggers: ReadonlyArray<{ readonly kind: string }> = Object.freeze([Object.freeze({ kind: 'connector-call' })]);
  readonly inputSchema: WaldeAnyConnectorTool['inputSchema'];
  readonly environment: WaldeConnector['environment'];
  readonly definitionHash: string;

  private readonly tool: WaldeAnyConnectorTool;
  private readonly label: string;
  private secrets: LoadedConnectorEnvironment['secrets'] = [];

  constructor(private readonly params: ConnectorToolTaskParams) {
    const { connector, connectorName, toolKey } = params;
    const tool: unknown = Object.prototype.hasOwnProperty.call(connector.tools, toolKey) ? connector.tools[toolKey] : undefined;
    if (!isWaldeConnectorTool(tool)) {
      throw new WaldeConfigurationError(`The connector "${connectorName}" has no tool "${toolKey}".`, { connector: connectorName, tool: toolKey });
    }
    this.tool = tool;
    this.label = connectorToolLabelOf(connectorName, toolKey);
    this.inputSchema = tool.inputSchema;
    this.environment = connector.environment;
    this.definitionHash = params.definitionHash;
  }

  async loadEnvironment(): Promise<void> {
    const source = this.params.configurationSource ?? getActiveConfigurationSource();
    this.secrets = (await loadConnectorEnvironment(this.params.connector, source)).secrets;
  }

  async handler(input: unknown): Promise<unknown> {
    return await this.tool.handler(input);
  }

  /** A parameter with a limit keeps the value the platform checked: a schema may not change it. */
  checkInput(params: { readonly received: unknown; readonly parsed: unknown; readonly event: TaskInvocationEvent<never> }): CheckedInput {
    const { limitedParameters } = params.event.source as ConnectorCallTriggerSource;
    // Arguments that are no object have no parameter, and a schema may accept them.
    const received = Object(params.received) as Readonly<Record<string, unknown>>;
    const parsed = Object(params.parsed) as Readonly<Record<string, unknown>>;
    const changed = limitedParameters.find((name) => Object.prototype.hasOwnProperty.call(received, name)
      && !isDeepStrictEqual(received[name], parsed[name]));
    return changed === undefined
      ? { ok: true }
      : { ok: false, reason: 'changed-value', message: `The inputSchema of ${this.label} changed the parameter "${changed}", which has a limit.` };
  }

  /** The JSON text of a result that matches its schema, is not too large and holds no secret. */
  checkOutput(output: unknown, logger: ITaskLogger): CheckedOutput {
    const text = this.textOf(output, logger);
    if (text === null) {
      return { ok: false, reason: 'invalid-output', message: `The result does not match the outputSchema of ${this.label}.` };
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_CONNECTOR_CALL_OUTPUT_BYTES) {
      return { ok: false, reason: 'output-too-large', message: `The result of ${this.label} has more than 1 MB as JSON.` };
    }
    if (this.reportsSecret(text, logger)) {
      return { ok: false, reason: 'secret-in-output', message: `The result of ${this.label} was withheld because it contained a secret.` };
    }
    return { ok: true, output: text };
  }

  inspectError(error: Error, logger: ITaskLogger): InspectedError {
    return this.reportsSecret(JSON.stringify([error.name, error.message, error.stack ?? '']), logger)
      ? { withheld: true, message: WITHHELD_ERROR_MESSAGE }
      : { withheld: false, message: error.message };
  }

  /** The parsed result as JSON; null when the schema refuses it, whose log line names the paths and never a value. */
  private textOf(output: unknown, logger: ITaskLogger): string | null {
    const refuse = (paths: readonly string[]): null => {
      logger.error('connector-tool.invalid-output', { tool: this.label, paths });
      return null;
    };
    try {
      const parsed = this.tool.outputSchema.safeParse(output);
      if (!parsed.success) {
        return refuse((parsed.error?.issues ?? []).map((issue) => (issue.path ?? []).map(String).join('.')));
      }
      const text: unknown = JSON.stringify(parsed.data);
      return typeof text === 'string' ? text : refuse([]);
    } catch {
      // A schema that throws, or a value JSON cannot hold. The error can
      // repeat the value, so the line does not carry it.
      return refuse([]);
    }
  }

  private reportsSecret(text: string, logger: ITaskLogger): boolean {
    const entry = findSecretInText(text, this.secrets);
    if (entry === null) {
      return false;
    }
    logger.error('connector-tool.secret-in-output', { tool: this.label, entry });
    return true;
  }
}
