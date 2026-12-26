import { describe, expect, it } from 'vitest';

import { planContainerPools } from '@/sdk/domain/interactors/cloud/plan-container-pools';
import type { CloudContainerPoolRuntimeDescriptor, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

const POOL: CloudContainerPoolRuntimeDescriptor = {
  kind: 'container-pool', name: 'shared', size: 'm1.medium', timeoutSeconds: 3_600, diskGb: 20, runsPerContainer: 20, maxContainers: 5, minWarm: 0, idleTimeoutSeconds: 600,
};
type Task = Pick<CloudTaskDescriptor, 'name' | 'permissions' | 'environment' | 'runtime'>;
const task = (name: string, members: Partial<Task> = {}): Task => ({ name, permissions: [], environment: [], runtime: POOL, ...members });
const secret = (name: string): Task['environment'] => [{ name, kind: 'secret', required: true }] as unknown as Task['environment'];

describe('planContainerPools', () => {
  it('groups the tasks of a pool by their access, whatever variables they declare', () => {
    const variable = [{ name: 'REGION', kind: 'variable', required: true }] as unknown as Task['environment'];
    const groups = planContainerPools({ tasks: [
      task('sync-crm', { environment: secret('CRM_TOKEN') }), task('sort-message'), task('draft-reply', { environment: variable }),
      task('health', { runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 } }),
    ] });
    expect(groups.map((group) => [group.pool, group.tasks, group.accessSet.secrets])).toEqual([
      ['shared', ['draft-reply', 'sort-message'], []],
      ['shared', ['sync-crm'], ['CRM_TOKEN']],
    ]);
    expect(groups[0]).toMatchObject({ size: 'm1.medium', runsPerContainer: 20, maxContainers: 5, minWarm: 0 });
    expect(groups[0]).not.toHaveProperty('kind');
    expect(groups[0].accessSetHash).not.toBe(groups[1].accessSetHash);
  });

  it('refuses one name with two declarations, also across groups', () => {
    expect(() => planContainerPools({ tasks: [task('a'), task('b', { environment: secret('X'), runtime: { ...POOL, minWarm: 1 } })] })).toThrow(
      'The runtime "shared" is declared twice with different settings, by a (container pool, m1.medium, 20 runs per container, 0 to 5 containers, idle 600 seconds, timeout 3600 seconds, 20 GB) and b (container pool, m1.medium, 20 runs per container, 1 to 5 containers, idle 600 seconds, timeout 3600 seconds, 20 GB). Export one value and use it in both tasks.',
    );
  });

  it('refuses a pool with the name of a shared Lambda', () => {
    expect(() => planContainerPools({ tasks: [task('a'), task('b', { runtime: { kind: 'grouped', name: 'shared', memoryMb: 512, timeoutSeconds: 30 } })] })).toThrow('and b (grouped). Export one value');
  });
});
