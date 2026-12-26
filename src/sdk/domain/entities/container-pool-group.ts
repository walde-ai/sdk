import type { AccessSet } from './access-set';
import type { ContainerSize } from './container-runtime-rule';

/** The options of a container pool, complete. Every limit applies to each group of the pool. */
export interface ContainerPoolSettings {
  readonly size: ContainerSize;
  /** The longest one run may take. */
  readonly timeoutSeconds: number;
  /** The disk of each container. */
  readonly diskGb: number;
  readonly runsPerContainer: number;
  readonly maxContainers: number;
  readonly minWarm: number;
  readonly idleTimeoutSeconds: number;
}

/** The tasks of a push that share the containers of a pool: they name it and declare the same access. */
export interface PlannedContainerPoolGroup extends ContainerPoolSettings {
  /** The pool's name. */
  readonly pool: string;
  readonly accessSet: AccessSet;
  readonly accessSetHash: string;
  /** Sorted; never empty. */
  readonly tasks: readonly string[];
}
