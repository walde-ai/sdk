import type { WaldeConnectorClass } from './connector';
import type { CloudApiEnvironmentDeclaration } from './environment';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import type { WaldeTaskRuntime } from './task-runtime-declaration';

/** One tool of a connector as data. */
export interface ConnectorToolDefinition {
  /** The tool's key in `tools`, `refundPayment`. */
  readonly key: string;
  /** The task it deploys as, `stripe-refund-payment`. */
  readonly taskName: string;
  /** The name a model reads, `stripe__refundPayment`. */
  readonly toolName: string;
  readonly description: string;
  /** The input side of `inputSchema`. */
  readonly inputJsonSchema: JsonSchemaDocument;
  /** The output side of `outputSchema`. */
  readonly outputJsonSchema: JsonSchemaDocument;
  /** Whether a retried step may run the operation once only. Always false: nothing declares it yet. */
  readonly oncePerStep: boolean;
  /** Whether the operation changes nothing. Always false: nothing declares it yet. */
  readonly readOnly: boolean;
  /** The SHA-256 of all of the above with the connector's name, description and instructions, in hexadecimal. */
  readonly definitionHash: string;
  /** The runtime as the tool declares it, unread. */
  readonly runtime: WaldeTaskRuntime | undefined;
}

/** A connector as data, its instructions included. */
export interface ConnectorDefinition {
  /** The name of the connector's file without its extension. */
  readonly name: string;
  readonly connectorClass: WaldeConnectorClass;
  /** From the header of `SKILL.md`. */
  readonly description: string;
  /** `SKILL.md` without its header. */
  readonly instructions: string;
  /** The variables and secrets the connector declares, sorted by name. */
  readonly environment: readonly CloudApiEnvironmentDeclaration[];
  /** The tools, sorted by key. */
  readonly tools: readonly ConnectorToolDefinition[];
}
