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

/** Every kind of runtime a task's `runtime` member accepts. */
export type WaldeTaskRuntime = WaldeDedicatedRuntime | WaldeGroupedRuntime | WaldePooledRuntime;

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
}
