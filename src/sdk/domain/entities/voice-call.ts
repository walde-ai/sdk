import type { BriefContextItem, CallEndReasonV1, CallLineV1, CallStateV1, ProjectContextItem } from '@walde.ai/ws-protocol';

/** One voice call between a person and an agent. */
export interface VoiceCall {
  readonly callId: string;
  /** The conversation that the call belongs to, also when the call has opened it. */
  readonly chatId: string;
  /** What carries the sound to the person, such as `hub`. */
  readonly provider: string;
  /** `inbound` for a call that the person started. */
  readonly direction: string;
  readonly state: CallStateV1;
  /** ISO 8601, as the two below. */
  readonly startedAt: string;
  /** `''` until the call is answered. */
  readonly answeredAt: string;
  /** `''` until the call is over. */
  readonly endedAt: string;
  /** `''` until the call is over. */
  readonly endReason: CallEndReasonV1 | '';
}

/** One thing that was said in a call. A line of the voice can hold words that nobody heard. */
export type VoiceCallLine = CallLineV1;

/** A line of a call as the read of its conversation carries it. */
export interface ChatCallLine extends VoiceCallLine {
  readonly callId: string;
  /** How many elements of `messages` come before it. */
  readonly messagesBefore: number;
}

/** A call with what was said in it so far. */
export interface VoiceCallDetail {
  readonly call: VoiceCall;
  readonly lines: readonly VoiceCallLine[];
}

/** Whom a person calls. The last two open a new conversation. */
export type VoiceCallTarget =
  | { readonly kind: 'conversation'; readonly chatId: string }
  | { readonly kind: 'site-agent'; readonly siteId: string; readonly profile: string }
  /** `context` holds the projects of the conversation, none included, and at most one brief. */
  | { readonly kind: 'walde-agent'; readonly agent: string; readonly context: readonly (ProjectContextItem | BriefContextItem)[] };

/** What the browser needs before it makes its offer. */
export interface VoiceCallPreparation {
  /** Relay servers whose credentials expire after five minutes. The list fits the `iceServers` of an `RTCPeerConnection`. */
  readonly iceServers: { urls: string[]; username?: string; credential?: string }[];
}

export interface StartVoiceCallInput {
  readonly target: VoiceCallTarget;
  /** The SDP of the browser's offer, at most 65,536 characters. */
  readonly sdpOffer: string;
}

export interface StartedVoiceCall {
  readonly call: VoiceCall;
  /** What the browser sets as its remote description. */
  readonly sdpAnswer: string;
}

export interface ReconnectVoiceCallInput {
  readonly callId: string;
  /** A new offer of the same `RTCPeerConnection`, after `restartIce()`. */
  readonly sdpOffer: string;
}
