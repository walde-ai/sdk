import type { WaldePermissionEntry } from './grant/walde-grant-set';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import type { WaldeModelCapability } from './model-capability';
import type { WaldeToolClass } from './tool';

/** A tool as data: everything an agent's bundle needs to offer it to a model. */
export interface ToolDefinition {
  /** The name of the tool's file without its extension, such as `get-order`. */
  readonly fileName: string;
  /** The name the model sees, such as `get_order`. */
  readonly toolName: string;
  readonly toolClass: WaldeToolClass;
  readonly description: string;
  /** The input side of `inputSchema`: what the model fills. */
  readonly inputJsonSchema: JsonSchemaDocument;
  /** The output side of `outputSchema`: what the model reads. */
  readonly outputJsonSchema: JsonSchemaDocument;
  /** The grants the tool declares, merged and sorted. */
  readonly permissions: readonly WaldePermissionEntry[];
  /** What the model must be able to perceive, each once. */
  readonly needs: readonly WaldeModelCapability[];
}
