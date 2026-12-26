import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConnector } from '@/sdk/domain/entities/connector';
import { RUNTIME_BRAND, WaldeRuntime } from '@/sdk/domain/entities/task-runtime-declaration';
import { readConnectorModule } from '../read-connector-module';

const FILE = '/project/src/connectors/stripe.ts';
const paths: string[] = [];
const documentReader = {
  read: (filePath: string): string => {
    paths.push(filePath);
    return '---\nname: stripe\ndescription: Refunds.\n---\nLook it up.\n';
  },
};

function read(runtime?: unknown) {
  class Stripe extends WaldeConnector {
    readonly tools = {
      refundPayment: this.tool({
        description: 'Refunds.', inputSchema: z.object({}), outputSchema: z.object({}), handler: async () => ({}),
        ...(runtime === undefined ? {} : { runtime: runtime as never }),
      }),
    };
  }
  return readConnectorModule({ Stripe }, FILE, documentReader);
}

describe('readConnectorModule', () => {
  it('answers plain data with the runtime of each tool complete, reading the SKILL.md beside the file', () => {
    const connector = read();
    expect(paths).toContain('/project/src/connectors/stripe/SKILL.md');
    expect(connector).toMatchObject({ name: 'stripe', className: 'Stripe', filePath: FILE, instructions: 'Look it up.\n' });
    expect(connector.tools[0].runtime).toEqual({ kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 });
    expect(JSON.parse(JSON.stringify(connector))).toEqual(connector);
  });

  it('accepts a Lambda the tools of the connector share', () => {
    expect(read(WaldeRuntime.grouped('stripe')).tools[0].runtime).toMatchObject({ kind: 'grouped', name: 'stripe' });
  });

  it('refuses a container', () => {
    expect(() => read({ [RUNTIME_BRAND]: true, kind: 'job' }))
      .toThrow("The tool stripe.refundPayment names a container runtime. A connector's tool runs on a Lambda only.");
  });

  it('accepts 780 seconds and refuses one more', () => {
    expect(read(WaldeRuntime.dedicated({ timeout: '780s' })).tools[0].runtime.timeoutSeconds).toBe(780);
    expect(() => read(WaldeRuntime.dedicated({ timeout: '781s' })))
      .toThrow("The tool stripe.refundPayment allows 781 seconds. A connector's tool runs for at most 780.");
  });
});
