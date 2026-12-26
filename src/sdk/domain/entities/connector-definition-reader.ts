import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { nameOfClassFile } from './cloud-class-file';
import { type WaldeAnyConnectorTool, type WaldeConnector, type WaldeConnectorClass, isWaldeConnectorClass, isWaldeConnectorTool } from './connector';
import type { ConnectorDefinition, ConnectorToolDefinition } from './connector-definition';
import {
  CONNECTOR_TOOL_KEY_PATTERN,
  MAX_CONNECTOR_TASK_NAME_LENGTH,
  MAX_CONNECTOR_TOOL_NAME_LENGTH,
  connectorTaskNameOf,
  connectorToolLabelOf,
  connectorToolNameOf,
} from './connector-naming';
import { readApiEnvironmentDeclarations } from './environment';
import {
  type JsonSchemaDocument,
  type JsonSchemaSide,
  MAX_TOOL_JSON_SCHEMA_BYTES,
  exportJsonSchema,
  jsonSchemaBytes,
} from './json-schema/export-json-schema';
import { kebabToPascal } from './resource-names';
import { sha256Hex } from './sha256-hex';
import { type SkillDocument, SKILL_DOCUMENT_FILE, readSkillDocument } from './skill-document';
import { MAX_TOOL_DESCRIPTION_LENGTH } from './tool-name';

export type { ConnectorDefinition, ConnectorToolDefinition } from './connector-definition';

type ConnectorSchemaMember = 'inputSchema' | 'outputSchema';

const SIDE_OF_MEMBER: Readonly<Record<ConnectorSchemaMember, JsonSchemaSide>> = Object.freeze({
  inputSchema: 'input',
  outputSchema: 'output',
});

/** What a connector is read from beside its class: the reader itself reads no disk. */
export interface ConnectorSources {
  readonly filePath: string;
  /** The text of the connector's `SKILL.md`; null when there is none. */
  readonly document: string | null;
}

function withoutFinalPeriod(sentence: string): string {
  return sentence.replace(/\.$/, '');
}

function readSchema(connector: string, key: string, tool: WaldeAnyConnectorTool, member: ConnectorSchemaMember): JsonSchemaDocument {
  const refusal = (reason: string): WaldeConfigurationError => new WaldeConfigurationError(
    `The ${member} of ${connectorToolLabelOf(connector, key)} cannot be exported to JSON Schema: ${withoutFinalPeriod(reason)}.`,
    { connector, tool: key },
  );
  const result = exportJsonSchema(tool[member], SIDE_OF_MEMBER[member], 'strict');
  if (result.kind === 'failed') {
    throw refusal(result.failure.kind === 'no-export' ? 'it has no JSON Schema export. Use zod 4.2.0 or later' : result.failure.reason);
  }
  if (result.schema.type !== 'object') {
    throw refusal('it must describe an object');
  }
  const bytes = jsonSchemaBytes(result.schema);
  if (bytes > MAX_TOOL_JSON_SCHEMA_BYTES) {
    throw refusal(`it is ${bytes} bytes; the limit is ${MAX_TOOL_JSON_SCHEMA_BYTES}`);
  }
  return result.schema;
}

function readDescription(connector: string, key: string, tool: WaldeAnyConnectorTool): string {
  const description: unknown = tool.description;
  if (typeof description !== 'string' || description.trim().length === 0 || description.length > MAX_TOOL_DESCRIPTION_LENGTH) {
    throw new WaldeConfigurationError(
      `The description of ${connectorToolLabelOf(connector, key)} must have 1 to ${MAX_TOOL_DESCRIPTION_LENGTH} characters.`,
      { connector, tool: key },
    );
  }
  return description;
}

/** Leaving a flag out means `false`. Anything but a boolean is refused, so a mistake never turns a protection off. */
function readFlag(connector: string, key: string, tool: WaldeAnyConnectorTool, member: 'oncePerStep' | 'readOnly'): boolean {
  const value: unknown = tool[member];
  if (value !== undefined && typeof value !== 'boolean') {
    throw new WaldeConfigurationError(`The member ${member} of the tool ${connectorToolLabelOf(connector, key)} must be true or false.`, { connector, tool: key });
  }
  return value === true;
}

function readFlags(connector: string, key: string, tool: WaldeAnyConnectorTool): Pick<ConnectorToolDefinition, 'oncePerStep' | 'readOnly'> {
  const oncePerStep = readFlag(connector, key, tool, 'oncePerStep');
  const readOnly = readFlag(connector, key, tool, 'readOnly');
  if (oncePerStep && readOnly) {
    throw new WaldeConfigurationError(
      `The tool ${connectorToolLabelOf(connector, key)} declares both oncePerStep and readOnly. A tool that only reads can run again.`,
      { connector, tool: key },
    );
  }
  return { oncePerStep, readOnly };
}

function readNames(connector: string, key: string): { readonly toolName: string; readonly taskName: string } {
  const details = { connector, tool: key };
  if (!CONNECTOR_TOOL_KEY_PATTERN.test(key)) {
    throw new WaldeConfigurationError(`The tool key "${key}" of the connector "${connector}" must be in camel case.`, details);
  }
  const toolName = connectorToolNameOf(connector, key);
  if (toolName.length > MAX_CONNECTOR_TOOL_NAME_LENGTH) {
    throw new WaldeConfigurationError(
      `The tool name "${toolName}" has ${toolName.length} characters. A model accepts at most ${MAX_CONNECTOR_TOOL_NAME_LENGTH}.`,
      details,
    );
  }
  const taskName = connectorTaskNameOf(connector, key);
  if (taskName.length > MAX_CONNECTOR_TASK_NAME_LENGTH) {
    throw new WaldeConfigurationError(
      `The tool "${key}" of the connector "${connector}" deploys as the task "${taskName}", which has ${taskName.length} characters. A task name has at most ${MAX_CONNECTOR_TASK_NAME_LENGTH}.`,
      details,
    );
  }
  return { toolName, taskName };
}

function readInstructions(connector: string, source: string | null): SkillDocument {
  const documentPath = `connectors/${connector}/${SKILL_DOCUMENT_FILE}`;
  if (source === null) {
    throw new WaldeConfigurationError(`The connector "${connector}" has no instructions. Write them in ${documentPath}.`, { connector });
  }
  const refusal = (rule: string): WaldeConfigurationError =>
    new WaldeConfigurationError(`${documentPath} is not valid: ${withoutFinalPeriod(rule)}.`, { connector });
  const reading = readSkillDocument(source);
  if (!reading.ok) {
    throw refusal(reading.refusal);
  }
  if (reading.document.name !== connector) {
    throw refusal(`"name" is "${reading.document.name}"; it must be "${connector}", the name of the connector's file`);
  }
  return reading.document;
}

function readTool(connector: string, document: SkillDocument, key: string, tool: WaldeAnyConnectorTool): ConnectorToolDefinition {
  const { toolName, taskName } = readNames(connector, key);
  const description = readDescription(connector, key, tool);
  const inputJsonSchema = readSchema(connector, key, tool, 'inputSchema');
  const outputJsonSchema = readSchema(connector, key, tool, 'outputSchema');
  if (typeof tool.handler !== 'function') {
    throw new WaldeConfigurationError(`The tool ${connectorToolLabelOf(connector, key)} has no handler.`, { connector, tool: key });
  }
  const { oncePerStep, readOnly } = readFlags(connector, key, tool);
  const definitionHash = sha256Hex(JSON.stringify([
    connector,
    document.description,
    document.text,
    key,
    toolName,
    description,
    inputJsonSchema,
    outputJsonSchema,
    oncePerStep,
    readOnly,
  ]));
  return Object.freeze({
    key,
    taskName,
    toolName,
    description,
    inputJsonSchema,
    outputJsonSchema,
    oncePerStep,
    readOnly,
    definitionHash,
    runtime: tool.runtime,
  });
}

/**
 * `ConnectorDefinitionReader` turns a connector and its `SKILL.md` into data,
 * as `ToolDefinitionReader` does for tools. It enforces the rules that one
 * file can break; those that need the whole project are `ReadCloudDescriptor`'s.
 * It throws `WaldeConfigurationError` on the first broken rule.
 */
export class ConnectorDefinitionReader {
  fromModule(moduleNamespace: object, sources: ConnectorSources): ConnectorDefinition {
    const name = nameOfClassFile(sources.filePath);
    const expected = kebabToPascal(name);
    const isDefault = isWaldeConnectorClass((moduleNamespace as { default?: unknown }).default);
    const classes = [...new Set(Object.values(moduleNamespace).filter(isWaldeConnectorClass))];
    if (isDefault || classes.length !== 1 || classes[0].name !== expected || (moduleNamespace as Record<string, unknown>)[expected] !== classes[0]) {
      throw new WaldeConfigurationError(
        `connectors/${name}.ts must export exactly one class that extends WaldeConnector, named ${expected}.`,
        { filePath: sources.filePath },
      );
    }
    return this.fromClass(classes[0], sources);
  }

  fromClass(connectorClass: WaldeConnectorClass, sources: ConnectorSources): ConnectorDefinition {
    const name = nameOfClassFile(sources.filePath);
    const document = readInstructions(name, sources.document);
    const connector = this.instantiate(connectorClass, name);
    if ('permissions' in connector) {
      throw new WaldeConfigurationError(
        `The connector "${name}" declares permissions. A connector's tool reaches its external service only. Read the site's data in a WaldeTool.`,
        { connector: name },
      );
    }
    const tools: unknown = connector.tools;
    const entries = typeof tools === 'object' && tools !== null ? Object.entries(tools) : [];
    if (entries.length === 0 || !entries.every(([, tool]) => isWaldeConnectorTool(tool))) {
      throw new WaldeConfigurationError(`The connector "${name}" must declare at least one tool with this.tool().`, { connector: name });
    }
    return Object.freeze({
      name,
      connectorClass,
      description: document.description,
      instructions: document.text,
      environment: Object.freeze(readApiEnvironmentDeclarations(connector)),
      tools: Object.freeze((entries as [string, WaldeAnyConnectorTool][])
        .map(([key, tool]) => readTool(name, document, key, tool))
        .sort((left, right) => (left.key < right.key ? -1 : 1))),
    });
  }

  private instantiate(connectorClass: WaldeConnectorClass, name: string): WaldeConnector {
    try {
      return new connectorClass();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new WaldeConfigurationError(`The connector "${name}" cannot be created: ${withoutFinalPeriod(reason)}.`, { connector: name });
    }
  }
}
