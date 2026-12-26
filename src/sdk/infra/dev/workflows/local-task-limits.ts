import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * After how long the engine gives up on the result of a step, as the platform
 * gives it for each kind of runtime. Nothing starts late locally, but the
 * deadline is a member of what a handler reads, so it is the same.
 */
const FUNCTION_SECONDS = 1_800;
/** A container starts within 900 seconds, reads its message within 900, ends 30 after its limit, and reports within 1,800. */
const CONTAINER_MARGIN_SECONDS = 900 + 30 + 1_800;
const JOB_START_SECONDS = 900;
const POOL_WAIT_SECONDS = 86_400;
/** An agent starts within 300 seconds and ends 300 after its limit, and two checks of 300 seconds look at it. */
const AGENT_MARGIN_SECONDS = 300 + 300 + 2 * 300;

export function resultWithinSecondsOf({ kind, timeoutSeconds }: Pick<CloudTaskRuntimeDescriptor, 'kind' | 'timeoutSeconds'>): number {
  switch (kind) {
    case 'job':
      return JOB_START_SECONDS + timeoutSeconds + CONTAINER_MARGIN_SECONDS;
    case 'container-pool':
      return POOL_WAIT_SECONDS + timeoutSeconds + CONTAINER_MARGIN_SECONDS;
    case 'dedicated':
    case 'grouped':
    case 'pooled':
      return FUNCTION_SECONDS;
  }
}

export function agentResultWithinSecondsOf(timeoutSeconds: number): number {
  return timeoutSeconds + AGENT_MARGIN_SECONDS;
}
