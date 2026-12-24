import { describe, expect, it } from 'vitest';

import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { planSharedLambdas, type PlanSharedLambdasInput } from '../cloud/plan-shared-lambdas';

type Task = PlanSharedLambdasInput['tasks'][number];

const NAMES = cloudLambdaNamesOf('site-1');
const grouped = (name: string, settings: { memoryMb?: number; timeoutSeconds?: number } = {}): CloudTaskRuntimeDescriptor =>
  ({ kind: 'grouped', name, memoryMb: 1024, timeoutSeconds: 30, ...settings });
const pooled = (name: string): CloudTaskRuntimeDescriptor => ({ kind: 'pooled', name, memoryMb: 1024, timeoutSeconds: 30 });
const DEDICATED: CloudTaskRuntimeDescriptor = { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 };

function task(name: string, runtime: CloudTaskRuntimeDescriptor, capabilities: ('read' | 'write')[] = ['read'], secrets: string[] = []): Task {
  return {
    name,
    runtime,
    permissions: capabilities.length === 0 ? [] : [{ kind: 'store', name: 'orders', capabilities }],
    environment: secrets.map((secret) => ({ name: secret, kind: 'secret', required: true })),
  } as unknown as Task;
}

const plan = (...tasks: Task[]) => planSharedLambdas({ tasks, names: NAMES });

describe('planSharedLambdas', () => {
  it('gives a grouped runtime one Lambda per access set, and leaves dedicated tasks out', () => {
    const lambdas = plan(
      task('list-orders', grouped('orders')),
      task('delete-order', grouped('orders'), ['write'], ['ERP_TOKEN']),
      task('get-order', grouped('orders')),
      task('create-order', grouped('orders'), ['write'], ['ERP_TOKEN']),
      task('health', DEDICATED, []),
    );
    expect(lambdas.map((lambda) => lambda.tasks).sort()).toEqual([['create-order', 'delete-order'], ['get-order', 'list-orders']]);
    expect(new Set(lambdas.map((lambda) => lambda.lambdaName)).size).toBe(2);
    for (const lambda of lambdas) {
      expect(lambda).toMatchObject({ kind: 'grouped', name: 'orders', memoryMb: 1024, timeoutSeconds: 30 });
      expect(lambda.lambdaName).toBe(NAMES.shared(lambda));
      expect(lambda.lambdaName).toMatch(/^site-1-[0-9a-f]{8}$/);
    }
    expect(lambdas.map((lambda) => lambda.lambdaName)).toEqual(lambdas.map((lambda) => lambda.lambdaName).sort());
  });

  it('gives a pooled runtime one Lambda with the access of every task', () => {
    const lambdas = plan(task('get-order', pooled('orders')), task('drop-order', pooled('orders'), ['write'], ['T']));
    expect(lambdas).toHaveLength(1);
    expect(lambdas[0]).toMatchObject({
      tasks: ['drop-order', 'get-order'],
      accessSet: { permissions: [{ kind: 'store', name: 'orders', capabilities: ['read', 'write'] }], secrets: ['T'], connectors: [] },
    });
  });

  it('names another Lambda when the access changes, and the same one when a task with equal access joins', () => {
    const [before] = plan(task('a', pooled('orders')));
    expect(plan(task('a', pooled('orders')), task('b', pooled('orders')))[0].lambdaName).toBe(before.lambdaName);
    expect(plan(task('a', pooled('orders'), ['read', 'write']))[0].lambdaName).not.toBe(before.lambdaName);
    expect(plan(task('a', grouped('orders')))[0].lambdaName).not.toBe(before.lambdaName);
  });

  it('sorts by runtime name, and answers nothing without a shared runtime', () => {
    expect(plan(task('a', grouped('orders')), task('b', pooled('lookups'))).map((lambda) => lambda.name)).toEqual(['lookups', 'orders']);
    expect(plan(task('health', DEDICATED))).toEqual([]);
  });

  it('takes two equal declarations as one runtime, and refuses two different ones', () => {
    expect(plan(task('get-order', grouped('orders')), task('list-orders', { ...grouped('orders') }))).toHaveLength(1);
    expect(() => plan(task('list-orders', grouped('orders', { memoryMb: 512 })), task('get-order', grouped('orders')))).toThrow(new WaldeConfigurationError(
      'The runtime "orders" is declared twice with different settings, by get-order (grouped, 1024 MB, 30 seconds) and list-orders (grouped, 512 MB, 30 seconds). Export one value and use it in both tasks.',
    ));
    expect(() => plan(task('get-order', grouped('orders')), task('list-orders', pooled('orders')))).toThrow('list-orders (pooled, 1024 MB, 30 seconds)');
    expect(() => plan(task('get-order', grouped('orders')), task('list-orders', grouped('orders', { timeoutSeconds: 1 })))).toThrow('(grouped, 1024 MB, 1 second)');
  });

  it('refuses two Lambdas with one name, shared or dedicated, and asks to rename the runtime', () => {
    const colliding = { dedicated: () => 'site-1-aaaaaaaa', shared: () => 'site-1-aaaaaaaa' };
    expect(() => planSharedLambdas({ tasks: [task('health', DEDICATED), task('a', grouped('orders'))], names: colliding })).toThrow(new WaldeConfigurationError(
      'The runtime "orders" gives the shared Lambda of a the name "site-1-aaaaaaaa", which the Lambda of health already has. Rename the runtime.',
    ));
    expect(() => planSharedLambdas({ tasks: [task('a', grouped('orders')), task('b', grouped('carts'))], names: colliding }))
      .toThrow('which the shared Lambda of b already has. Rename the runtime.');
  });
});
