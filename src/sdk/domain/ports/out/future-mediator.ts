import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { SerializedResult } from '@/sdk/domain/entities/serialized-result';

/**
 * Port for mediating SDK reads through an external executor (e.g. the hub's
 * service worker). A mediable future offers its dehydrated descriptor to the
 * mediator on `resolve()`; a serialized result is honored as-is, while a
 * decline (`null`) falls back to local execution.
 */
export interface FutureMediator {
  /**
   * Offers one command for mediated execution. Returns the serialized result
   * when the command was served, or `null` to decline (the future then
   * executes locally). Throwing is equivalent to declining.
   */
  mediate(command: CommandDescriptor): Promise<SerializedResult | null>;
}
