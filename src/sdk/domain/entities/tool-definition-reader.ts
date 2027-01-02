import { cloudFileError, nameOfClassFile, readClassOfFile } from './cloud-class-file';
import { STRIPE_GRANT_KIND_NAME } from './grant/stripe-grant';
import { WaldeGrantSet } from './grant/walde-grant-set';
import type { JsonSchemaDocument, JsonSchemaSide } from './json-schema/export-json-schema';
import { WALDE_MODEL_CAPABILITIES, type WaldeModelCapability, isWaldeModelCapability } from './model-capability';
import { readModelSchema } from './model-schema-reader';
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
  return readModelSchema(tool[member], {
    filePath: source.filePath,
    subject: `"${member}" of tool "${source.fileName}"`,
    side: SIDE_OF_MEMBER[member],
    isObject: member === 'inputSchema',
  });
}

function readNeeds(tool: WaldeAnyTool, source: ToolSource): readonly WaldeModelCapability[] {
  const declared: unknown = tool.needs;
  if (!Array.isArray(declared) || !declared.every(isWaldeModelCapability) || new Set(declared).size !== declared.length) {
    throw cloudFileError(source.filePath, `"needs" of tool "${source.fileName}" must list WaldeModel.IMAGES or WaldeModel.PDFS, each once.`);
  }
  return Object.freeze(WALDE_MODEL_CAPABILITIES.filter((capability) => declared.includes(capability)));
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
    const permissions = WaldeGrantSet.fromPermissions(tool.permissions, toolClass.name).entries();
    if (permissions.some(({ kind }) => kind === STRIPE_GRANT_KIND_NAME)) {
      throw cloudFileError(filePath, `tool "${fileName}" grants Stripe. A tool of an agent cannot use the Stripe account of the stage. Call Stripe from a task or an API.`);
    }
    return Object.freeze({
      fileName,
      toolName: toolNameOf(fileName),
      toolClass,
      description: readDescription(tool, source),
      inputJsonSchema: readSchema(tool, 'inputSchema', source),
      outputJsonSchema: readSchema(tool, 'outputSchema', source),
      needs: readNeeds(tool, source),
      permissions: Object.freeze([...permissions]),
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
