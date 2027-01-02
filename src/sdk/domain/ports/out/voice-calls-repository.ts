import type { ReconnectVoiceCallInput, StartedVoiceCall, StartVoiceCallInput, VoiceCallDetail, VoiceCallPreparation } from '@/sdk/domain/entities/voice-call';

/** Port for the voice calls of the signed-in person. Each method throws `WaldeCallError` when the platform refuses. */
export interface VoiceCallsRepository {
  prepare(): Promise<VoiceCallPreparation>;
  start(input: StartVoiceCallInput): Promise<StartedVoiceCall>;
  get(callId: string): Promise<VoiceCallDetail>;
  reconnect(input: ReconnectVoiceCallInput): Promise<{ readonly sdpAnswer: string }>;
  hangUp(callId: string): Promise<void>;
}
