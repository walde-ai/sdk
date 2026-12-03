import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';

/**
 * Capability interface for futures whose parameters and result are both
 * structured-clone-safe, so the future can cross a mediation boundary. A
 * future implements `dehydrate()` to emit its command descriptor; the SDK's
 * hydration entry point reconstructs an equivalent future from the
 * descriptor. Futures carrying callbacks, ports, or live listeners that
 * cannot structured-clone simply do not implement this interface — the
 * capability is strictly opt-in.
 */
export interface MediableFuture {
  dehydrate(): CommandDescriptor;
}
