import type { CloudToolDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { ToolDefinition } from '@/sdk/domain/entities/tool-definition';
import { ToolDefinitionReader } from '@/sdk/domain/entities/tool-definition-reader';

/**
 * Reads a tool file into its definition. Called once per tool file by the
 * push's generated descriptor entry and by `WaldeDevServer` on startup, so
 * both apply one rule set.
 */
export class ReadToolsModule {
  constructor(private readonly reader: ToolDefinitionReader) {}

  execute(moduleNamespace: object, filePath: string): ToolDefinition {
    return this.reader.fromModule(moduleNamespace, filePath);
  }
}

/**
 * The tool of a file as plain data. The push's generated descriptor entry
 * calls it inside the child process, which writes what it answers as JSON.
 */
export function readToolsModule(moduleNamespace: object, filePath: string): CloudToolDescriptor {
  const { toolClass, ...definition } = new ReadToolsModule(new ToolDefinitionReader()).execute(moduleNamespace, filePath);
  return Object.freeze({ ...definition, filePath, className: toolClass.name });
}
