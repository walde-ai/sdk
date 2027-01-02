import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { WaldeModel } from '../model-capability';
import { WaldeStore } from '../store';
import { WaldeStripe } from '../stripe';
import { WaldeTool } from '../tool';
import { ToolDefinitionReader } from '../tool-definition-reader';

const FILE = '/home/anna/shop/dev/cloud/src/tools/get-order.ts';
const SHOWN = 'dev/cloud/src/tools/get-order.ts';

class OrdersStore extends WaldeStore {}

abstract class Base extends WaldeTool<unknown, unknown> {
  readonly description: string = 'Returns one order.';
  readonly inputSchema: WaldeTool<unknown, unknown>['inputSchema'] = z.object({ orderId: z.string() });
  readonly outputSchema: WaldeTool<unknown, unknown>['outputSchema'] = z.object({ status: z.string().default('paid') });
  async handler(): Promise<unknown> {
    return {};
  }
}

function toolWith(members: Record<string, unknown>): object {
  class GetOrder extends Base {
    constructor() {
      super();
      Object.assign(this, members);
    }
  }
  return { GetOrder };
}

const read = (moduleNamespace: object, filePath: string = FILE): unknown => new ToolDefinitionReader().fromModule(moduleNamespace, filePath);

describe('ToolDefinitionReader', () => {
  it('reads a tool into its definition', () => {
    const { GetOrder } = toolWith({ permissions: [OrdersStore.grant().read()] }) as { GetOrder: object };
    expect(read({ GetOrder, SOMETHING: 1 })).toEqual({
      fileName: 'get-order',
      toolName: 'get_order',
      toolClass: GetOrder,
      description: 'Returns one order.',
      inputJsonSchema: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] },
      outputJsonSchema: { type: 'object', properties: { status: { type: 'string', default: 'paid' } }, required: ['status'], additionalProperties: false },
      permissions: [{ kind: 'store', name: 'orders', capabilities: ['read'] }],
      needs: [],
    });
    expect(read(toolWith({ needs: [WaldeModel.PDFS, WaldeModel.IMAGES] }))).toMatchObject({ needs: ['images', 'pdfs'] });
  });

  class OrderReader extends Base {}
  const { GetOrder } = toolWith({}) as { GetOrder: object };
  class Other extends Base {}
  const refusals: ReadonlyArray<readonly [string, object, string, string]> = [
    ['no WaldeTool class', { value: 1 }, FILE, `${SHOWN}: The file exports no class that extends WaldeTool.`],
    ['a wrong class name', { OrderReader }, FILE, `${SHOWN}: For "get-order.ts" the class must be named "GetOrder"; found "OrderReader".`],
    ['two classes', { GetOrder, Other }, FILE, `${SHOWN}: The file exports 2 classes that extend WaldeTool ("GetOrder", "Other"); export exactly one.`],
    ['a default export', { default: GetOrder }, FILE, `${SHOWN}: The class "GetOrder" is the default export; export it by name.`],
    ['a reserved name', {}, '/p/dev/cloud/src/tools/skill.ts', 'dev/cloud/src/tools/skill.ts: The tool name "skill" is reserved. Reserved are "message_user", "terminate_task", "skill", "view_file", "list_files", and every name that starts with "case_". Rename the file.'],
    ['the name of a tool for files', {}, '/p/dev/cloud/src/tools/view-file.ts', 'dev/cloud/src/tools/view-file.ts: The tool name "view_file" is reserved. Reserved are "message_user", "terminate_task", "skill", "view_file", "list_files", and every name that starts with "case_". Rename the file.'],
    ['a name of the cases', {}, '/p/dev/cloud/src/tools/case-close.ts', 'dev/cloud/src/tools/case-close.ts: The tool name "case_close" is reserved. Reserved are "message_user", "terminate_task", "skill", "view_file", "list_files", and every name that starts with "case_". Rename the file.'],
    ['two dashes in a row', {}, '/p/dev/cloud/src/tools/get--order.ts', 'dev/cloud/src/tools/get--order.ts: The tool name "get__order" has a double underscore, which belongs to the tools of a connector. Rename the file.'],
    ['a file name out of the pattern', {}, '/p/dev/cloud/src/tools/GetOrder.ts', 'dev/cloud/src/tools/GetOrder.ts: The file name must have 1 to 60 lowercase letters, digits, or inner dashes. Rename the file.'],
    ['no description', toolWith({ description: undefined }), FILE, `${SHOWN}: "description" of tool "get-order" must have 1 to 4000 characters.`],
    ['a long description', toolWith({ description: 'x'.repeat(4001) }), FILE, `${SHOWN}: "description" of tool "get-order" must have 1 to 4000 characters.`],
    ...([['sound'], ['images', 'images'], 'images', undefined]).map((needs) => (
      [`the needs ${JSON.stringify(needs)}`, toolWith({ needs }), FILE, `${SHOWN}: "needs" of tool "get-order" must list WaldeModel.IMAGES or WaldeModel.PDFS, each once.`] as const
    )),
    ['an environment', toolWith({ environment: {} }), FILE, `${SHOWN}: tool "get-order" declares "environment". A tool reads no variable and no secret; write a connector for a service that needs a key.`],
    ['a grant on Stripe', toolWith({ permissions: [WaldeStripe.grant().read()] }), FILE, `${SHOWN}: tool "get-order" grants Stripe. A tool of an agent cannot use the Stripe account of the stage. Call Stripe from a task or an API.`],
    ['an input that is no object', toolWith({ inputSchema: z.string() }), FILE, `${SHOWN}: "inputSchema" of tool "get-order" must describe an object.`],
    ['a schema that cannot be expressed', toolWith({ inputSchema: z.object({ at: z.date() }) }), FILE, `${SHOWN}: "inputSchema" of tool "get-order" cannot be exported completely to JSON Schema: Date cannot be represented in JSON Schema.`],
    ['a library without the export', toolWith({ inputSchema: { safeParse: () => ({ success: true }) } }), FILE, `${SHOWN}: "inputSchema" of tool "get-order" has no JSON Schema export. Use zod 4.2.0 or later.`],
  ];

  it.each(refusals)('refuses %s', (_case, moduleNamespace, filePath, message) => {
    expect(() => read(moduleNamespace, filePath)).toThrow(WaldeConfigurationError);
    expect(() => read(moduleNamespace, filePath)).toThrow(new WaldeConfigurationError(message));
  });

  it('refuses a schema over 64 KiB with its size', () => {
    const outputSchema = z.string().describe('x'.repeat(71_204 - '{"type":"string","description":""}'.length));
    expect(() => read(toolWith({ outputSchema }))).toThrow(
      new WaldeConfigurationError(`${SHOWN}: "outputSchema" of tool "get-order" is 71204 bytes as JSON Schema; the limit is 65536.`),
    );
  });
});
