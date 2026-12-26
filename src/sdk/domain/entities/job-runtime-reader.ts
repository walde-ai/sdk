import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudJobRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

import { JOB_RUNTIME_DEFAULTS } from './container-runtime-rule';
import { readContainerSettings } from './container-settings-reader';

/** What `readJobRuntime` reads: the options as they were written, and how a refusal names their owner. */
export interface ReadJobRuntimeInput {
  readonly declaredOptions: unknown;
  readonly triggerKinds: readonly string[];
  readonly refusal: (message: string) => WaldeConfigurationError;
}

/** A job, complete. A schedule, an event or a workflow starts it, never a request. The profile of an agent reads its runtime here too. */
export function readJobRuntime({ declaredOptions, triggerKinds, refusal }: ReadJobRuntimeInput): CloudJobRuntimeDescriptor {
  const settings = readContainerSettings({ declaredOptions, label: 'a job', defaults: JOB_RUNTIME_DEFAULTS, refusal });
  if (triggerKinds.includes('http-api')) {
    throw refusal('declares a job, but a Cloud API answers its caller within 30 seconds; start the job from a workflow.');
  }
  return Object.freeze({ kind: 'job', ...settings });
}
