import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { SerializedResult } from '@/sdk/domain/entities/serialized-result';

/**
 * Offers one command to the mediator, normalizing every failure mode to a
 * decline: an absent mediator, a mediator that throws, and a mediator that
 * returns `null` all resolve to `null`, and the caller falls back to local
 * execution.
 */
export async function consultMediator(
  mediator: FutureMediator | undefined,
  command: CommandDescriptor,
): Promise<SerializedResult | null> {
  if (!mediator) {
    return null;
  }
  try {
    return await mediator.mediate(command);
  } catch {
    return null;
  }
}
