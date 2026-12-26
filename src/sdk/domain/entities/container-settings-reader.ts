import type { WaldeConfigurationError } from '@/sdk/domain/errors';

import { isContainerSize, isJobDiskGb, isJobTimeoutSeconds, type ContainerSize } from './container-runtime-rule';
import { parseWaldeDuration } from './walde-duration';

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A value as a refusal quotes it. */
export function shown(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/** What every container has: its size, the longest run and its disk. */
export function readContainerSettings(input: {
  readonly declaredOptions: unknown;
  readonly label: 'a job' | 'a container pool';
  readonly defaults: { readonly timeoutSeconds: number; readonly diskGb: number };
  readonly refusal: (message: string) => WaldeConfigurationError;
}): { size: ContainerSize; timeoutSeconds: number; diskGb: number } {
  const { label, defaults, refusal } = input;
  const options = isObject(input.declaredOptions) ? input.declaredOptions : {};
  const { size, timeout } = options;
  if (!isContainerSize(size)) {
    throw refusal(`declares ${label} with size ${shown(size)}; use c1, m1 or r1 with medium, large, xlarge, 2xlarge or 4xlarge, such as 'm1.large'.`);
  }
  const timeoutSeconds = timeout === undefined ? defaults.timeoutSeconds : parseWaldeDuration(timeout);
  if (!isJobTimeoutSeconds(timeoutSeconds)) {
    throw refusal(`declares ${label} with timeout ${shown(timeout)}; a timeout is a whole number followed by s, m, h or d, such as '90m' or '2h'.`);
  }
  const diskGb = options.disk === undefined ? defaults.diskGb : options.disk;
  if (!isJobDiskGb(diskGb)) {
    throw refusal(`declares ${label} with disk ${shown(diskGb)}; disk is a whole number of GB from 20 to 200.`);
  }
  return { size, timeoutSeconds, diskGb };
}
