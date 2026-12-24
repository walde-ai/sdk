/**
 * The limits and the defaults of a `dedicated` runtime: a Lambda of the
 * task's own. The push reads them to refuse a declaration and to complete
 * one, and the platform's manifest reader applies the same limits again
 * from its copy of this module (`packages/api/src/domain/entities/task/
 * dedicated-runtime-rule.ts`), which a parity test holds to this one; the
 * module therefore imports nothing.
 *
 * The largest memory is the quota AWS gives a new account, since every
 * tenant has an account of its own: a larger function would be refused in
 * the middle of a deploy. A task reached over HTTP has thirty seconds,
 * because the site's distribution stops waiting for its answer then.
 */
export const DEDICATED_RUNTIME_LIMITS = Object.freeze({
  minMemoryMb: 256,
  maxMemoryMb: 3008,
  minTimeoutSeconds: 1,
  maxTimeoutSeconds: 900,
  maxHttpApiTimeoutSeconds: 30,
});

/** What a task that declares no runtime, or leaves an option out, runs with. */
export const DEDICATED_RUNTIME_DEFAULTS = Object.freeze({ memoryMb: 512, timeoutSeconds: 30 });

/** Whether a value is a memory a dedicated runtime accepts: a whole number of megabytes inside the limits. */
export function isDedicatedRuntimeMemoryMb(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= DEDICATED_RUNTIME_LIMITS.minMemoryMb
    && value <= DEDICATED_RUNTIME_LIMITS.maxMemoryMb;
}

/** Whether a value is a timeout a dedicated runtime accepts: a whole number of seconds inside the limits. */
export function isDedicatedRuntimeTimeoutSeconds(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= DEDICATED_RUNTIME_LIMITS.minTimeoutSeconds
    && value <= DEDICATED_RUNTIME_LIMITS.maxTimeoutSeconds;
}
