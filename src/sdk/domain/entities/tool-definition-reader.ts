import { cloudFileError, nameOfClassFile, readClassOfFile } from './cloud-class-file';
import { WaldeGrantSet } from './grant/walde-grant-set';
import {
  type JsonSchemaDocument,
  type JsonSchemaSide,
  MAX_TOOL_JSON_SCHEMA_BYTES,
  exportJsonSchema,
  jsonSchemaBytes,
} from './json-schema/export-json-schema';
import { type WaldeAnyTool, type WaldeToolClass, isWaldeToolClass } from './tool';
import type { ToolDefinition } from './tool-definition';
import { MAX_TOOL_DESCRIPTION_LENGTH, refusedToolNameReason, toolNameOf } from './tool-name';

/** The two schemas of a tool, each exported on the side the model works with. */
type ToolSchemaMember = 'inputSchema' | 'outputSchema';

const SIDE_OF_MEMBER: Readonly<Record<ToolSchemaMember, JsonSchemaSide>> = Object.freeze({
  inputSchema: 'input',
  outputSchema: 'output',
});

/** The tool a refusal names: its file, and the file's name. */
interface ToolSource {
  readonly filePath: string;
  readonly fileName: string;
}

function readDescription(tool: WaldeAnyTool, source: ToolSource): string {
  const description: unknown = tool.description;
  if (typeof description !== 'string' || description.trim().length === 0 || description.length > MAX_TOOL_DESCRIPTION_LENGTH) {
    throw cloudFileError(source.filePath, `"description" of tool "${source.fileName}" must have 1 to ${MAX_TOOL_DESCRIPTION_LENGTH} characters.`);
  }
  return description;
}

function readSchema(tool: WaldeAnyTool, member: ToolSchemaMember, source: ToolSource): JsonSchemaDocument {
  const subject = `"${member}" of tool "${source.fileName}"`;
  const result = exportJsonSchema(tool[member], SIDE_OF_MEMBER[member], 'strict');
  if (result.kind === 'failed') {
    if (result.failure.kind === 'no-export') {
      throw cloudFileError(source.filePath, `${subject} has no JSON Schema export. Use zod 4.2.0 or later.`);
    }
    throw cloudFileError(source.filePath, `${subject} cannot be exported completely to JSON Schema: ${result.failure.reason}.`);
  }
  if (member === 'inputSchema' && result.schema.type !== 'object') {
    throw cloudFileError(source.filePath, `${subject} must describe an object.`);
  }
  const bytes = jsonSchemaBytes(result.schema);
  if (bytes > MAX_TOOL_JSON_SCHEMA_BYTES) {
    throw cloudFileError(source.filePath, `${subject} is ${bytes} bytes as JSON Schema; the limit is ${MAX_TOOL_JSON_SCHEMA_BYTES}.`);
  }
  return result.schema;
}

/**
 * `ToolDefinitionReader` turns a tool into data, as `FilesDefinitionReader`
 * does for file stores. `fromModule` applies the rules of the file and
 * `fromClass` those of the members. Both throw `WaldeConfigurationError` on
 * the first broken rule, with a message that starts with the file.
 */
export class ToolDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): ToolDefinition {
    // The name comes first: a reserved one is refused whatever the file holds.
    const refusal = refusedToolNameReason(toolNameOf(nameOfClassFile(filePath)));
    if (refusal !== null) {
      throw cloudFileError(filePath, refusal);
    }
    const toolClass = readClassOfFile({ moduleNamespace, filePath, baseClassName: 'WaldeTool', isClass: isWaldeToolClass });
    return this.fromClass(toolClass, filePath);
  }

  fromClass(toolClass: WaldeToolClass, filePath: string): ToolDefinition {
    const fileName = nameOfClassFile(filePath);
    const source: ToolSource = { filePath, fileName };
    const tool = this.instantiate(toolClass, source);
    if ('environment' in tool) {
      throw cloudFileError(filePath, `tool "${fileName}" declares "environment". A tool reads no variable and no secret; write a connector for a service that needs a key.`);
    }
    return Object.freeze({
      fileName,
      toolName: toolNameOf(fileName),
      toolClass,
      description: readDescription(tool, source),
      inputJsonSchema: readSchema(tool, 'inputSchema', source),
      outputJsonSchema: readSchema(tool, 'outputSchema', source),
      permissions: Object.freeze([...WaldeGrantSet.fromPermissions(tool.permissions, toolClass.name).entries()]),
    });
  }

  private instantiate(toolClass: WaldeToolClass, source: ToolSource): WaldeAnyTool {
    try {
      return new toolClass();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw cloudFileError(source.filePath, `tool "${source.fileName}" cannot be created: ${reason}`);
    }
  }
}
