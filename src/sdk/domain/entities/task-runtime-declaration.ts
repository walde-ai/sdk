import type { ContainerSize } from './container-runtime-rule';
import type { WaldeDuration } from './walde-duration';

export type { WaldeDuration } from './walde-duration';

/**
 * The brand a runtime value carries under this key. It marks a value as
 * created by a `WaldeRuntime` factory, so the push can refuse a hand-written
 * literal. The symbol is registered globally: a project's bundle and the CLI
 * may each carry their own copy of the SDK.
 */
export const RUNTIME_BRAND: unique symbol = Symbol.for('walde.task.runtime');

export interface WaldeDedicatedRuntimeOptions {
  /** Memory in megabytes, a whole number from 256 to 3008; 512 when left out. More memory also brings more CPU. */
  readonly memory?: number;
  /** The longest one run may take, such as `'45s'` or `'10m'`: up to 15 minutes, and up to 30 seconds on a Cloud API; `'30s'` when left out. */
  readonly timeout?: WaldeDuration;
}

/** A Lambda of the task's own, as `WaldeRuntime.dedicated(...)` builds it, with the options as they were written. */
export interface WaldeDedicatedRuntime {
  readonly [RUNTIME_BRAND]: true;
  readonly kind: 'dedicated';
  readonly options: WaldeDedicatedRuntimeOptions;
}

/** The memory and the timeout of every Lambda of a shared runtime, with the values, limits and defaults of a dedicated one. */
export interface WaldeSharedRuntimeOptions {
  /** Memory in megabytes, a whole number from 256 to 3008; 512 when left out. It applies to every task of the runtime. */
  readonly memory?: number;
  /** The longest one run may take, such as `'10s'`; `'30s'` when left out. */
  readonly timeout?: WaldeDuration;
}

/** A Lambda for each distinct set of access among the tasks that name the runtime, as `WaldeRuntime.grouped(...)` builds it. */
export interface WaldeGroupedRuntime {
  readonly [RUNTIME_BRAND]: true;
  readonly kind: 'grouped';
  readonly name: string;
  readonly options: WaldeSharedRuntimeOptions;
}

/** One Lambda for every task that names the runtime, as `WaldeRuntime.pooled(...)` builds it. */
export interface WaldePooledRuntime {
  readonly [RUNTIME_BRAND]: true;
  readonly kind: 'pooled';
  readonly name: string;
  readonly options: WaldeSharedRuntimeOptions;
}

/**
 * The size of a container: `c1`, `m1` or `r1`, with about 2, 4 or 8 GB of
 * memory for each vCPU, and `medium` (1 vCPU) to `4xlarge` (16 vCPU).
 */
export type WaldeContainerSize = ContainerSize;

export interface WaldeJobRuntimeOptions {
  /** The vCPU and the memory of the container, such as `'m1.large'`. The cost of a run follows it, so it has no default. */
  readonly size: WaldeContainerSize;
  /** The longest one run may take, such as `'90m'`, `'2h'` or `'3d'`, with no upper limit; `'1h'` when left out. */
  readonly timeout?: WaldeDuration;
  /** The disk in GB, a whole number from 20 to 200; 20 when left out. */
  readonly disk?: number;
}

/** A Fargate container of its own for each run, as `WaldeRuntime.job(...)` builds it, with the options as they were written. */
export interface WaldeJobRuntime {
  readonly [RUNTIME_BRAND]: true;
  readonly kind: 'job';
  readonly options: WaldeJobRuntimeOptions;
}

export interface WaldeContainerPoolOptions {
  /** The vCPU and the memory of each container, such as `'m1.medium'`. The cost follows it, so it has no default. */
  readonly size: WaldeContainerSize;
  /** How many runs one container holds, 1 to 100; each gets an equal share of its memory, at least 100 MB. 20 when left out. */
  readonly runsPerContainer?: number;
  /** The most containers of one group, 1 to 50; further runs wait. 5 when left out. */
  readonly maxContainers?: number;
  /** How many containers of each group stay on without a run, 0 to `maxContainers`. The account pays for them by the minute. 0 when left out. */
  readonly minWarm?: number;
  /** How long a container without a run stays on, `'1m'` to `'24h'`; `'10m'` when left out. */
  readonly idleTimeout?: WaldeDuration;
  /** The longest one run may take, with the values of a job; `'1h'` when left out. The wait for a place does not count. */
  readonly timeout?: WaldeDuration;
  /** The disk of each container in GB, shared by its runs, a whole number from 20 to 200; 20 when left out. */
  readonly disk?: number;
}

/** Fargate containers that each hold several runs, as `WaldeRuntime.containerPool(...)` builds it, with the options as they were written. */
export interface WaldeContainerPoolRuntime {
  readonly [RUNTIME_BRAND]: true;
  readonly kind: 'container-pool';
  readonly name: string;
  readonly options: WaldeContainerPoolOptions;
}

/** Every kind of runtime a task's `runtime` member accepts. */
export type WaldeTaskRuntime = WaldeDedicatedRuntime | WaldeGroupedRuntime | WaldePooledRuntime | WaldeJobRuntime | WaldeContainerPoolRuntime;

/**
 * Where a task runs. A task names its runtime in its optional `runtime`
 * member; one that names none runs in a Lambda of its own with 512 MB and
 * 30 seconds.
 *
 * A factory never refuses its options: a throw in a constant of a module
 * would surface as a failed import, without the name of the task. The push
 * and `walde dev` check the value when they read the task.
 */
export abstract class WaldeRuntime {
  /** A Lambda of the task's own. The default. Two tasks that share the value have the same settings and one Lambda each. */
  static dedicated(options: WaldeDedicatedRuntimeOptions = {}): WaldeDedicatedRuntime {
    return Object.freeze({ [RUNTIME_BRAND]: true as const, kind: 'dedicated' as const, options: Object.freeze({ ...options }) });
  }
  /**
   * One Lambda for each distinct set of access among the tasks that name
   * the runtime: tasks share it only when they declare the same permissions
   * and the same secrets, so none gains access it did not ask for. The tasks
   * point at one exported value.
   */
  static grouped(name: string, options: WaldeSharedRuntimeOptions = {}): WaldeGroupedRuntime {
    return Object.freeze({ [RUNTIME_BRAND]: true as const, kind: 'grouped' as const, name, options: Object.freeze({ ...options }) });
  }

  /**
   * One Lambda for every task that names the runtime, with the access of all
   * of them: the code of each task can reach the secrets and the AWS
   * permissions of the others. `this.cloud()` and `this.env` still answer
   * only what the running task declares.
   */
  static pooled(name: string, options: WaldeSharedRuntimeOptions = {}): WaldePooledRuntime {
    return Object.freeze({ [RUNTIME_BRAND]: true as const, kind: 'pooled' as const, name, options: Object.freeze({ ...options }) });
  }

  /**
   * A container of its own for each run, for work that takes longer than a
   * Lambda may or needs more memory. A schedule, an event or a step of a
   * workflow starts a job; a Cloud API cannot be one. A retry starts the handler from the beginning, so a job that
   * runs for days stores its progress.
   */
  static job(options: WaldeJobRuntimeOptions): WaldeJobRuntime {
    return Object.freeze({ [RUNTIME_BRAND]: true as const, kind: 'job' as const, options: Object.freeze({ ...options }) });
  }

  /**
   * Containers that each hold several runs of tasks with the same access, for
   * work that mostly waits. Tasks that name the pool share a container only
   * when they declare the same permissions and the same secrets, and every
   * limit applies to each such group. A run has a process of its own, and it
   * cannot start a program or a worker thread; a task that needs one is a job.
   */
  static containerPool(name: string, options: WaldeContainerPoolOptions): WaldeContainerPoolRuntime {
    return Object.freeze({ [RUNTIME_BRAND]: true as const, kind: 'container-pool' as const, name, options: Object.freeze({ ...options }) });
  }
}
