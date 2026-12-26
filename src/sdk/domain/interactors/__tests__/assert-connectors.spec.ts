import { describe, expect, it } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudConnectorDescriptor, CloudDescriptorRunOutput, CloudTaskDescriptor, CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { connectorTaskDescriptorsOf } from '../cloud/read-connector-module';
import { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';

const DEDICATED: CloudTaskRuntimeDescriptor = { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 };
const ORDERS: CloudTaskRuntimeDescriptor = { kind: 'grouped', name: 'orders', memoryMb: 512, timeoutSeconds: 30 };
const KEY = { name: 'STRIPE_SECRET_KEY', kind: 'secret' as const, required: true };

function connector(name: string, change: { secret?: string; runtime?: CloudTaskRuntimeDescriptor } = {}): CloudConnectorDescriptor {
  return {
    name, className: 'C', filePath: `/project/src/connectors/${name}.ts`, description: 'd', instructions: 'i',
    environment: [{ ...KEY, name: change.secret ?? KEY.name }, { name: 'SHOP_URL', kind: 'variable', required: true }],
    tools: [{
      key: 'refundPayment', taskName: `${name}-refund-payment`, toolName: `${name}__refundPayment`, description: 'd',
      inputJsonSchema: {}, outputJsonSchema: {}, oncePerStep: false, readOnly: false, definitionHash: 'h', runtime: change.runtime ?? DEDICATED,
    }],
  } as CloudConnectorDescriptor;
}

function api(name: string, change: Partial<CloudTaskDescriptor> = {}): CloudTaskDescriptor {
  return { name, kind: 'api', triggers: [{ kind: 'http-api', routeName: name }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, runtime: DEDICATED, ...change };
}

function read(connectors: CloudConnectorDescriptor[], change: Partial<CloudDescriptorRunOutput> = {}) {
  const output: CloudDescriptorRunOutput = {
    stores: [], userPools: [], taskFiles: {}, userPoolFiles: {}, failures: [], connectors, ...change,
    tasks: [...(change.tasks ?? []), ...connectors.flatMap(connectorTaskDescriptorsOf)],
  };
  return new ReadCloudDescriptor({ run: async () => output })
    .execute({ taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: '/project/src/stores' });
}

describe('ReadCloudDescriptor: the connectors of a project', () => {
  it('answers them sorted by name, with their tools as tasks that need no trigger', async () => {
    const descriptor = await read([connector('stripe'), connector('github', { secret: 'GITHUB_TOKEN' })]);
    expect(descriptor.connectors?.map(({ name }) => name)).toEqual(['github', 'stripe']);
    expect(descriptor.tasks.map(({ name, kind, triggers }) => [name, kind, triggers])).toEqual([
      ['github-refund-payment', 'connector-tool', []], ['stripe-refund-payment', 'connector-tool', []],
    ]);
  });

  it('answers none when the runner predates them, and lets a plain variable be shared', async () => {
    expect((await read([], { connectors: undefined })).connectors).toEqual([]);
    await expect(read([connector('stripe')], { tasks: [api('checkout', { environment: [{ name: 'SHOP_URL', kind: 'variable', required: true }] })] })).resolves.toBeDefined();
  });

  const pool = {
    name: 'users', default: true, selfSignUp: true, groups: [], attributes: [], mfa: 'off', terminationProtection: true,
    identityProviders: [{ kind: 'google', clientIdVariable: 'GOOGLE_ID', clientSecretSecret: KEY.name }],
  } as unknown as CloudDescriptorRunOutput['userPools'][number];

  it.each<[string, CloudConnectorDescriptor[], Partial<CloudDescriptorRunOutput>, string]>([
    ['a task', [connector('stripe')], { tasks: [api('checkout', { environment: [KEY] })] }, 'the task "checkout"'],
    ['another connector', [connector('stripe'), connector('billing')], {}, 'the connector "billing"'],
    ['a user pool', [connector('stripe')], { userPools: [pool] }, 'the user pool "users"'],
  ])('refuses a secret that %s declares too', async (_case, connectors, change, other) => {
    const refused = read(connectors, change);
    await expect(refused).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(refused).rejects.toThrow(
      `The cloud code cannot be pushed. The secret STRIPE_SECRET_KEY belongs to the connector "stripe" and is also declared by ${other}. Declare a second secret with its own key.`,
    );
  });

  it('refuses a runtime shared with a task or with another connector', async () => {
    const expected = (other: string): string =>
      `The cloud code cannot be pushed. The runtime "orders" is shared by the connector tool stripe.refundPayment and by "${other}". A connector's tools share a Lambda only with each other.`;
    const stripe = connector('stripe', { runtime: ORDERS });
    await expect(read([stripe], { tasks: [api('create-order', { runtime: ORDERS })] })).rejects.toThrow(expected('create-order'));
    await expect(read([stripe, connector('github', { secret: 'GITHUB_TOKEN', runtime: ORDERS })])).rejects.toThrow(expected('github-refund-payment'));
  });

  it('refuses a skill with the name of a connector', async () => {
    const skills = [{ name: 'stripe' }] as unknown as CloudDescriptorRunOutput['skills'];
    await expect(read([connector('stripe')], { skills }))
      .rejects.toThrow('The cloud code cannot be pushed. The connector and the skill "stripe" have the same name. An agent loads both by name.');
  });
});
