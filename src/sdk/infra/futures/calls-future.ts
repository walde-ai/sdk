import { Future, Result, err, ok } from '@/std';

import type { StartedVoiceCall, StartVoiceCallInput, VoiceCallDetail, VoiceCallPreparation } from '@/sdk/domain/entities/voice-call';
import { WaldeUsageError, type WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { VoiceCallsRepository } from '@/sdk/domain/ports/out/voice-calls-repository';

export interface CallsFutureParams {
  readonly voiceCallsRepo: VoiceCallsRepository;
}

/** One request about a voice call, sent when it is resolved. Never mediated: a worker must not repeat it, nor answer it from its cache. */
export class CallOperationFuture<Value> extends Future<Value, never> {
  constructor(private readonly run: () => Promise<Value>) {
    super({ parent: undefined as never });
  }

  /** A refusal of the platform resolves to `err(WaldeCallError)`. */
  async resolve(): Promise<Result<Value, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `admin.calls()`: voice calls between the signed-in person and an agent. Where they are switched off, every request is refused as `not-available`. */
export class CallsFuture extends Future<never, never> {
  constructor(private readonly params: CallsFutureParams) {
    super({ parent: undefined as never });
  }

  /** The relay servers, which the browser needs before it makes its offer. */
  prepare(): CallOperationFuture<VoiceCallPreparation> {
    return new CallOperationFuture(() => this.params.voiceCallsRepo.prepare());
  }

  /** Starts a call with the browser's offer, and resolves to the answer to it. */
  start(input: StartVoiceCallInput): CallOperationFuture<StartedVoiceCall> {
    return new CallOperationFuture(() => this.params.voiceCallsRepo.start(input));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('CallsFuture is a navigation future and cannot be resolved directly. Call .prepare() or .start({ target, sdpOffer }).');
  }
}

export interface CallFutureParams extends CallsFutureParams {
  readonly callId: string;
}

/** `admin.call({ id })`: one voice call. */
export class CallFuture extends Future<never, never> {
  constructor(private readonly params: CallFutureParams) {
    super({ parent: undefined as never });
  }

  /** The call and what was said in it, for everybody who may read its conversation. */
  get(): CallOperationFuture<VoiceCallDetail> {
    const { callId, voiceCallsRepo } = this.params;
    return new CallOperationFuture(() => voiceCallsRepo.get(callId));
  }

  /** Takes the call over to another network of the same device. Only for the person in the call. */
  reconnect({ sdpOffer }: { readonly sdpOffer: string }): CallOperationFuture<{ readonly sdpAnswer: string }> {
    const { callId, voiceCallsRepo } = this.params;
    return new CallOperationFuture(() => voiceCallsRepo.reconnect({ callId, sdpOffer }));
  }

  /** Ends the call, and does nothing to one that is over. Only for the person in the call. */
  hangUp(): CallOperationFuture<void> {
    const { callId, voiceCallsRepo } = this.params;
    return new CallOperationFuture(() => voiceCallsRepo.hangUp(callId));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('CallFuture is a navigation future and cannot be resolved directly. Call .get(), .reconnect({ sdpOffer }) or .hangUp().');
  }
}
