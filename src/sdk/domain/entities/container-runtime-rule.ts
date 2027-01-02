/**
 * The sizes, the limits and the defaults of a `job` runtime: a Fargate
 * container of its own for each run. The push reads them to refuse a
 * declaration and to complete one, and the platform applies them again from
 * its copy of this module (`packages/api/src/domain/entities/task/
 * container-runtime-rule.ts`), which a parity test holds to this one; the
 * module therefore imports nothing.
 *
 * Every size is a pair of vCPU and memory that Fargate offers. The names
 * follow EC2: `c1` has about 2 GB for each vCPU, `m1` 4 GB and `r1` 8 GB,
 * less where Fargate offers less.
 */
export const CONTAINER_SIZES = Object.freeze({
  'c1.medium': Object.freeze({ vcpu: 1, memoryGb: 2 }),
  'c1.large': Object.freeze({ vcpu: 2, memoryGb: 4 }),
  'c1.xlarge': Object.freeze({ vcpu: 4, memoryGb: 8 }),
  'c1.2xlarge': Object.freeze({ vcpu: 8, memoryGb: 16 }),
  'c1.4xlarge': Object.freeze({ vcpu: 16, memoryGb: 32 }),
  'm1.medium': Object.freeze({ vcpu: 1, memoryGb: 4 }),
  'm1.large': Object.freeze({ vcpu: 2, memoryGb: 8 }),
  'm1.xlarge': Object.freeze({ vcpu: 4, memoryGb: 16 }),
  'm1.2xlarge': Object.freeze({ vcpu: 8, memoryGb: 32 }),
  'm1.4xlarge': Object.freeze({ vcpu: 16, memoryGb: 64 }),
  'r1.medium': Object.freeze({ vcpu: 1, memoryGb: 8 }),
  'r1.large': Object.freeze({ vcpu: 2, memoryGb: 16 }),
  'r1.xlarge': Object.freeze({ vcpu: 4, memoryGb: 30 }),
  'r1.2xlarge': Object.freeze({ vcpu: 8, memoryGb: 60 }),
  'r1.4xlarge': Object.freeze({ vcpu: 16, memoryGb: 120 }),
});

/** The name of a size, such as `'m1.large'`. */
export type ContainerSize = keyof typeof CONTAINER_SIZES;

/** What a job runs with when its declaration leaves an option out. The size has no default. */
export const JOB_RUNTIME_DEFAULTS = Object.freeze({ timeoutSeconds: 3_600, diskGb: 20 });

/** The disk of a job in GB: what Fargate includes, and the most it offers. */
export const JOB_DISK_LIMITS = Object.freeze({ minDiskGb: 20, maxDiskGb: 200 });

/**
 * A job may take as long as it needs. The upper value, 100 years, only
 * catches typing errors, because times are computed from it later.
 */
export const JOB_TIMEOUT_LIMITS = Object.freeze({ minTimeoutSeconds: 1, maxTimeoutSeconds: 3_153_600_000 });

/** Whether a value is the name of a size. */
export function isContainerSize(value: unknown): value is ContainerSize {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CONTAINER_SIZES, value);
}

/** Whether a value is a timeout a job accepts: a whole number of seconds inside the limits. */
export function isJobTimeoutSeconds(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= JOB_TIMEOUT_LIMITS.minTimeoutSeconds
    && value <= JOB_TIMEOUT_LIMITS.maxTimeoutSeconds;
}

/** Whether a value is a disk a job accepts: a whole number of GB inside the limits. */
export function isJobDiskGb(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= JOB_DISK_LIMITS.minDiskGb
    && value <= JOB_DISK_LIMITS.maxDiskGb;
}

/** What a container pool runs with when its declaration leaves an option out. The size has no default. */
export const CONTAINER_POOL_DEFAULTS = Object.freeze({
  /**
   * Measured on Fargate (`docs/infra/task-container-image.md`, "The load
   * test"): 10 runs that work like an agent take 55% of the memory of a
   * `c1.medium`, the smallest size, and 20 fill it.
   */
  runsPerContainer: 10,
  maxContainers: 5,
  minWarm: 0,
  idleTimeoutSeconds: 600,
  timeoutSeconds: 3_600,
  diskGb: 20,
});

/** The limits of a container pool; its timeout and its disk are bound as those of a job. */
export const CONTAINER_POOL_LIMITS = Object.freeze({
  minRunsPerContainer: 1,
  maxRunsPerContainer: 100,
  /** Measured in the same test: the largest process of a run held 168 MB, here rounded up to 10 MB. */
  minMemoryPerRunMb: 170,
  minContainers: 1,
  maxContainers: 50,
  minIdleTimeoutSeconds: 60,
  maxIdleTimeoutSeconds: 86_400,
});

function isWholeNumberIn(value: unknown, range: { readonly min: number; readonly max: number }): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max;
}

/** Whether a value is a number of runs a container of a pool may hold, whatever its size. */
export function isPoolRunsPerContainer(value: unknown): value is number {
  return isWholeNumberIn(value, { min: CONTAINER_POOL_LIMITS.minRunsPerContainer, max: CONTAINER_POOL_LIMITS.maxRunsPerContainer });
}

/** Whether a value is a number of containers a group of a pool may have. */
export function isPoolMaxContainers(value: unknown): value is number {
  return isWholeNumberIn(value, { min: CONTAINER_POOL_LIMITS.minContainers, max: CONTAINER_POOL_LIMITS.maxContainers });
}

/** Whether a value is a number of containers a group may keep on, given the most it may have. */
export function isPoolMinWarm(value: unknown, maxContainers: number): value is number {
  return isWholeNumberIn(value, { min: 0, max: maxContainers });
}

/** Whether a value is a time a container of a pool may stay idle: a whole number of seconds inside the limits. */
export function isPoolIdleTimeoutSeconds(value: unknown): value is number {
  return isWholeNumberIn(value, { min: CONTAINER_POOL_LIMITS.minIdleTimeoutSeconds, max: CONTAINER_POOL_LIMITS.maxIdleTimeoutSeconds });
}

/** The equal share of the container's memory that each run of a pool gets, in whole MB. */
export function poolMemoryPerRunMb(size: ContainerSize, runsPerContainer: number): number {
  return Math.floor((CONTAINER_SIZES[size].memoryGb * 1_024) / runsPerContainer);
}

/** The most runs a container of a size may hold so that each gets the least memory a run needs. */
export function maxPoolRunsPerContainer(size: ContainerSize): number {
  return Math.min(CONTAINER_POOL_LIMITS.maxRunsPerContainer, Math.floor((CONTAINER_SIZES[size].memoryGb * 1_024) / CONTAINER_POOL_LIMITS.minMemoryPerRunMb));
}
