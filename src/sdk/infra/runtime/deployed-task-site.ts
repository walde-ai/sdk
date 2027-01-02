import type { TaskSite } from '@/sdk/domain/entities/task-context';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** The variable of a deployed task's Lambda or container that holds the address of its stage. */
export const SITE_URL_VARIABLE = 'WALDE_SITE_URL';

/**
 * The stage of a deployed task, from the variable that a push and the
 * environment sync write. A task that never reads its address runs without
 * the variable, so only the reading of `url` throws.
 */
export function deployedTaskSite(readEnvironment: (name: string) => string | undefined): TaskSite {
  const url = readEnvironment(SITE_URL_VARIABLE);
  if (url !== undefined && url !== '') {
    return Object.freeze({ url });
  }
  return Object.freeze(Object.defineProperty({}, 'url', { get: refuseUnknownAddress })) as TaskSite;
}

function refuseUnknownAddress(): never {
  throw new WaldeConfigurationError(
    `This task does not know the address of its site, because ${SITE_URL_VARIABLE} is not set. Push the site again with walde push.`,
    { variable: SITE_URL_VARIABLE },
  );
}
