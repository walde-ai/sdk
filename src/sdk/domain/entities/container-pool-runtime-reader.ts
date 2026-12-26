import type { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudContainerPoolRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

import {
  CONTAINER_POOL_DEFAULTS,
  CONTAINER_POOL_LIMITS,
  isPoolIdleTimeoutSeconds,
  isPoolMaxContainers,
  isPoolMinWarm,
  isPoolRunsPerContainer,
  maxPoolRunsPerContainer,
  poolMemoryPerRunMb,
} from './container-runtime-rule';
import { readContainerSettings, shown } from './container-settings-reader';
import { parseWaldeDuration } from './walde-duration';

/** A container pool, complete. Its runs are started as those of a job are. */
export function readContainerPoolRuntime(input: {
  readonly name: string;
  readonly declaredOptions: unknown;
  readonly triggerKinds: readonly string[];
  readonly refusal: (message: string) => WaldeConfigurationError;
}): CloudContainerPoolRuntimeDescriptor {
  const { declaredOptions, refusal } = input;
  const options = (typeof declaredOptions === 'object' && declaredOptions !== null ? declaredOptions : {}) as Record<string, unknown>;
  const settings = readContainerSettings({ declaredOptions, label: 'a container pool', defaults: CONTAINER_POOL_DEFAULTS, refusal });
  const runsPerContainer = options.runsPerContainer === undefined ? CONTAINER_POOL_DEFAULTS.runsPerContainer : options.runsPerContainer;
  if (!isPoolRunsPerContainer(runsPerContainer)) {
    throw refusal(`declares a container pool with runsPerContainer ${shown(runsPerContainer)}; use a whole number from 1 to 100.`);
  }
  const memoryPerRunMb = poolMemoryPerRunMb(settings.size, runsPerContainer);
  if (memoryPerRunMb < CONTAINER_POOL_LIMITS.minMemoryPerRunMb) {
    throw refusal(
      `declares a container pool with ${runsPerContainer} runs in ${settings.size}, which leaves ${memoryPerRunMb} MB for each run; a run needs at least ${CONTAINER_POOL_LIMITS.minMemoryPerRunMb} MB. Use at most ${maxPoolRunsPerContainer(settings.size)} runs, or a larger size.`,
    );
  }
  const maxContainers = options.maxContainers === undefined ? CONTAINER_POOL_DEFAULTS.maxContainers : options.maxContainers;
  if (!isPoolMaxContainers(maxContainers)) {
    throw refusal(`declares a container pool with maxContainers ${shown(maxContainers)}; use a whole number from 1 to 50.`);
  }
  const minWarm = options.minWarm === undefined ? CONTAINER_POOL_DEFAULTS.minWarm : options.minWarm;
  if (!isPoolMinWarm(minWarm, maxContainers)) {
    throw refusal(`declares a container pool with minWarm ${shown(minWarm)}; use a whole number from 0 to maxContainers (${maxContainers}).`);
  }
  const { idleTimeout } = options;
  const idleTimeoutSeconds = idleTimeout === undefined ? CONTAINER_POOL_DEFAULTS.idleTimeoutSeconds : parseWaldeDuration(idleTimeout);
  if (!isPoolIdleTimeoutSeconds(idleTimeoutSeconds)) {
    throw refusal(`declares a container pool with idleTimeout ${shown(idleTimeout)}; use 1 minute to 24 hours, such as '10m'.`);
  }
  if (input.triggerKinds.includes('http-api')) {
    throw refusal('declares a container pool, but a Cloud API answers its caller within 30 seconds; start the task from a workflow.');
  }
  return Object.freeze({ kind: 'container-pool', name: input.name, ...settings, runsPerContainer, maxContainers, minWarm, idleTimeoutSeconds });
}
