import { describe, expect, it } from 'vitest';

import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import { RecordingTaskLogger } from '@/sdk/infra/runtime/task-testing';
import { nodeDeclaredEnvironmentProvider } from '@/sdk/infra/runtime/node-declared-environment-provider';
import { WaldeCloudRelay } from '@/sdk/infra/futures/walde-cloud-future';
import { none, some } from '@/std';

const VALUES: Record<string, string> = { API_TOKEN: 'canary-token', ECB_URL: 'canary-url' };

const cloud = new WaldeCloudRelay(
  () => { throw new Error('nothing is published here'); },
  () => ({
    loadSiteKeys: async () => undefined,
    readVariable: (name: string) => (VALUES[name] === undefined ? none() : some(VALUES[name])),
    readSecret: (name: string) => (VALUES[name] === undefined ? none() : some(VALUES[name])),
  }) as unknown as IConfigurationSource,
);

/** Runs `work` as an execution of a task that declares the names given, and answers the lines it logged. */
async function linesOf(declared: string[], work: () => Promise<void>) {
  const logger = new RecordingTaskLogger();
  await nodeDeclaredEnvironmentProvider.run({ declaredNames: new Set(declared), logger }, work);
  return logger.entries();
}

describe('WaldeCloudRelay: a read the running task does not declare', () => {
  it('logs nothing for a declared read', async () => {
    expect(await linesOf(['API_TOKEN', 'ECB_URL'], async () => {
      expect(cloud.secret('API_TOKEN')).toMatchObject({ value: 'canary-token' });
      expect(cloud.variable('ECB_URL')).toMatchObject({ value: 'canary-url' });
    })).toEqual([]);
  });

  it('warns once per execution and name, without the value, and answers as it would without the warning', async () => {
    const read = async (): Promise<void> => {
      expect(cloud.secret('API_TOKEN')).toMatchObject({ value: 'canary-token' });
      expect(cloud.secret('API_TOKEN')).toMatchObject({ value: 'canary-token' });
      expect(cloud.variable('MISSING').isNone()).toBe(true);
    };
    const expected = [
      { severity: 'WARN', message: 'Undeclared environment entry read', fields: { name: 'API_TOKEN', kind: 'secret', found: true } },
      { severity: 'WARN', message: 'Undeclared environment entry read', fields: { name: 'MISSING', kind: 'variable', found: false } },
    ];

    expect(await linesOf([], read)).toEqual(expected);
    expect(await linesOf([], read)).toEqual(expected);
  });

  it('keeps two concurrent executions apart', async () => {
    const pause = () => new Promise<void>((resolve) => setImmediate(resolve));
    const read = async (): Promise<void> => {
      await pause();
      cloud.variable('ECB_URL');
      await pause();
      cloud.secret('API_TOKEN');
    };

    const [first, second] = await Promise.all([linesOf(['API_TOKEN'], read), linesOf(['ECB_URL'], read)]);

    expect(first.map((line) => line.fields.name)).toEqual(['ECB_URL']);
    expect(second.map((line) => line.fields.name)).toEqual(['API_TOKEN']);
  });

  it('logs nothing outside an execution', () => {
    expect(cloud.secret('API_TOKEN')).toMatchObject({ value: 'canary-token' });
    expect(nodeDeclaredEnvironmentProvider.current()).toBeUndefined();
  });
});
