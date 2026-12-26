import { accessSetHash, accessSetOf } from '@/sdk/domain/entities/access-set';
import type { PlannedContainerPoolGroup } from '@/sdk/domain/entities/container-pool-group';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudContainerPoolRuntimeDescriptor, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

type PlannedTask = Pick<CloudTaskDescriptor, 'name' | 'permissions' | 'environment' | 'runtime'>;

type PoolTask = PlannedTask & { readonly runtime: CloudContainerPoolRuntimeDescriptor };

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isPoolTask(task: PlannedTask): task is PoolTask {
  return task.runtime.kind === 'container-pool';
}

/** Every setting of a pool in one text, which is also what tells two declarations apart. */
function describeSettings(runtime: CloudContainerPoolRuntimeDescriptor): string {
  return [
    'container pool',
    runtime.size,
    `${runtime.runsPerContainer} runs per container`,
    `${runtime.minWarm} to ${runtime.maxContainers} containers`,
    `idle ${runtime.idleTimeoutSeconds} seconds`,
    `timeout ${runtime.timeoutSeconds} seconds`,
    `${runtime.diskGb} GB`,
  ].join(', ');
}

function describeOther({ name, runtime }: PlannedTask): string {
  return runtime.kind === 'container-pool' ? `${name} (${describeSettings(runtime)})` : `${name} (${runtime.kind})`;
}

/** One name stands for one value: a pool and a shared Lambda of the same name are two declarations as well. */
function assertOneDeclaration(first: PoolTask, tasks: readonly PlannedTask[]): void {
  const other = tasks.find(({ runtime }) => {
    if (runtime.kind === 'dedicated' || runtime.kind === 'job' || runtime.name !== first.runtime.name) {
      return false;
    }
    return runtime.kind !== 'container-pool' || describeSettings(runtime) !== describeSettings(first.runtime);
  });
  if (other !== undefined) {
    throw new WaldeConfigurationError(
      `The runtime "${first.runtime.name}" is declared twice with different settings, by ${describeOther(first)} and ${describeOther(other)}. Export one value and use it in both tasks.`,
      { runtime: first.runtime.name, tasks: [first.name, other.name] },
    );
  }
}

/**
 * The groups of the container pools of a push, sorted by pool, then by their
 * first task: one per distinct access set among the tasks that name a pool.
 * Each group has containers of its own, and the platform's manifest reader
 * computes the sets again.
 *
 * Throws `WaldeConfigurationError` when two tasks declare one name with
 * different settings.
 */
export function planContainerPools(input: { readonly tasks: readonly PlannedTask[] }): PlannedContainerPoolGroup[] {
  const sorted = [...input.tasks].sort((left, right) => compare(left.name, right.name));
  const groups = new Map<string, PlannedContainerPoolGroup>();
  for (const task of sorted.filter(isPoolTask)) {
    assertOneDeclaration(task, sorted);
    const { kind: _kind, name: pool, ...settings } = task.runtime;
    const accessSet = accessSetOf(task);
    const hash = accessSetHash(accessSet);
    const key = `${pool}#${hash}`;
    const tasks = Object.freeze([...(groups.get(key)?.tasks ?? []), task.name]);
    groups.set(key, Object.freeze({ pool, ...settings, accessSet, accessSetHash: hash, tasks }));
  }
  return [...groups.values()].sort((left, right) => compare(left.pool, right.pool) || compare(left.tasks[0], right.tasks[0]));
}
