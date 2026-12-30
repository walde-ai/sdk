import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeTool } from '@/sdk/domain/entities/tool';
import { ToolDefinitionReader } from '@/sdk/domain/entities/tool-definition-reader';

import { ReadToolsModule, readToolsModule } from '../read-tools-module';

const FILE = '/home/anna/shop/dev/cloud/src/tools/get-order.ts';

class GetOrder extends WaldeTool<unknown, string> {
  readonly description = 'Returns one order.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();
  async handler(): Promise<string> {
    return 'paid';
  }
}

describe('ReadToolsModule', () => {
  it('answers the definition of the file, with its class', () => {
    const definition = new ReadToolsModule(new ToolDefinitionReader()).execute({ GetOrder }, FILE);
    expect(definition).toMatchObject({ fileName: 'get-order', toolName: 'get_order', toolClass: GetOrder });
  });

  it('answers the child process plain data that survives JSON', () => {
    const descriptor = readToolsModule({ GetOrder }, FILE);
    expect(descriptor).toEqual({
      filePath: FILE,
      fileName: 'get-order',
      toolName: 'get_order',
      className: 'GetOrder',
      description: 'Returns one order.',
      inputJsonSchema: { type: 'object', properties: {} },
      outputJsonSchema: { type: 'string' },
      permissions: [],
      needs: [],
    });
    expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor);
  });

  it('refuses a file that breaks a rule, naming it', () => {
    expect(() => readToolsModule({}, FILE)).toThrow('dev/cloud/src/tools/get-order.ts: The file exports no class that extends WaldeTool.');
  });
});
