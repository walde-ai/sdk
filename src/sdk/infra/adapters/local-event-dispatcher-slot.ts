import type { ILocalEventDispatcher } from '@/sdk/domain/ports/out/local-event-dispatcher';

/**
 * The one local event dispatcher of the process, as the dev server behind
 * `walde dev` installs it before any task module loads. The setter is
 * re-exported as `setLocalEventDispatcher` from `make-walde-cloud.ts`, the
 * module that holds every other composition seam of the cloud surface; it
 * lives here so `ConsoleEventPublisher` can read the slot without importing
 * the module that constructs it.
 */
let dispatcher: ILocalEventDispatcher | null = null;

export function setLocalEventDispatcherSlot(next: ILocalEventDispatcher | null): void {
  dispatcher = next;
}

export function localEventDispatcherSlot(): ILocalEventDispatcher | null {
  return dispatcher;
}
