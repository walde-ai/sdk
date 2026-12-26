import { accessSetHash, accessSetOf, mergeAccessSets, type AccessSet } from '@/sdk/domain/entities/access-set';
import type { CloudLambdaNames, PlannedSharedLambda } from '@/sdk/domain/entities/shared-lambda';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudSharedRuntimeDescriptor, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

export interface PlanSharedLambdasInput {
  /** Every task of the push, the ones with a Lambda of their own included: no two Lambdas may share a name. */
  readonly tasks: readonly Pick<CloudTaskDescriptor, 'name' | 'permissions' | 'environment' | 'runtime'>[];
  readonly names: CloudLambdaNames;
}

interface SharingTask {
  readonly name: string;
  readonly runtime: CloudSharedRuntimeDescriptor;
  readonly accessSet: AccessSet;
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sameDeclaration(left: CloudSharedRuntimeDescriptor, right: CloudSharedRuntimeDescriptor): boolean {
  return left.kind === right.kind && left.memoryMb === right.memoryMb && left.timeoutSeconds === right.timeoutSeconds;
}

function describeDeclaration({ name, runtime }: SharingTask): string {
  const seconds = `${runtime.timeoutSeconds} ${runtime.timeoutSeconds === 1 ? 'second' : 'seconds'}`;
  return `${name} (${runtime.kind}, ${runtime.memoryMb} MB, ${seconds})`;
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  }
  return groups;
}

/**
 * The shared Lambdas of a push, sorted by runtime name, then Lambda name: for a
 * `grouped` runtime one per distinct access set among the tasks that name it,
 * for a `pooled` one a single Lambda with the merged set. The push builds one
 * bundle per entry and `walde dev` prints them; the platform's manifest
 * reader computes the grouping again.
 *
 * Throws `WaldeConfigurationError` when two tasks declare one runtime name
 * with different settings, and when two Lambdas of the push would have one
 * name.
 */
export function planSharedLambdas(input: PlanSharedLambdasInput): PlannedSharedLambda[] {
  const sharing = input.tasks
    .flatMap((task): SharingTask[] => (task.runtime.kind !== 'grouped' && task.runtime.kind !== 'pooled'
      ? []
      : [{ name: task.name, runtime: task.runtime, accessSet: accessSetOf(task) }]))
    .sort((left, right) => compare(left.name, right.name));

  const planned: PlannedSharedLambda[] = [];
  for (const [runtimeName, tasks] of groupBy(sharing, (task) => task.runtime.name)) {
    const [first] = tasks;
    const other = tasks.find((task) => !sameDeclaration(first.runtime, task.runtime));
    if (other !== undefined) {
      throw new WaldeConfigurationError(
        `The runtime "${runtimeName}" is declared twice with different settings, by ${describeDeclaration(first)} and ${describeDeclaration(other)}. Export one value and use it in both tasks.`,
        { runtime: runtimeName, tasks: [first.name, other.name] },
      );
    }
    const { kind, memoryMb, timeoutSeconds } = first.runtime;
    const groups = kind === 'pooled' ? [tasks] : [...groupBy(tasks, (task) => accessSetHash(task.accessSet)).values()];
    for (const group of groups) {
      const accessSet = mergeAccessSets(group.map((task) => task.accessSet));
      const identity = { kind, name: runtimeName, accessSetHash: accessSetHash(accessSet) };
      planned.push(Object.freeze({
        ...identity,
        lambdaName: input.names.shared(identity),
        accessSet,
        tasks: Object.freeze(group.map((task) => task.name)),
        memoryMb,
        timeoutSeconds,
      }));
    }
  }
  planned.sort((left, right) => compare(left.name, right.name) || compare(left.lambdaName, right.lambdaName));
  refuseCollisions(input, planned);
  return planned;
}

/** Eight characters can collide: a push in which two Lambdas would have one name is refused, and another runtime name avoids it. */
function refuseCollisions(input: PlanSharedLambdasInput, planned: readonly PlannedSharedLambda[]): void {
  const holders = new Map(input.tasks
    .filter((task) => task.runtime.kind === 'dedicated')
    .map((task): [string, string] => [input.names.dedicated(task.name), `the Lambda of ${task.name}`]));
  for (const lambda of planned) {
    const holder = holders.get(lambda.lambdaName);
    const description = `the shared Lambda of ${lambda.tasks.join(', ')}`;
    if (holder !== undefined) {
      throw new WaldeConfigurationError(
        `The runtime "${lambda.name}" gives ${description} the name "${lambda.lambdaName}", which ${holder} already has. Rename the runtime.`,
        { runtime: lambda.name, lambdaName: lambda.lambdaName },
      );
    }
    holders.set(lambda.lambdaName, description);
  }
}
