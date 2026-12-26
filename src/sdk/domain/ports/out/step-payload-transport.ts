import type { StepInputV1, StepOutputUploadV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';

export interface TransferLimit {
  /** When the transfer must have ended, in epoch milliseconds; `Infinity` when nothing stops the task. */
  readonly until: number;
}

/** An input that did not fit in the message of a step: where it is, and what it must be. */
export interface StoredStepInput extends Omit<Extract<StepInputV1, { kind: 'stored' }>, 'kind'>, TransferLimit {}

/** An output that does not fit in the result of a step. */
export interface StepOutputUpload extends TransferLimit {
  readonly form: StepOutputUploadV1;
  /** The hash of `body`, which names the object. */
  readonly sha256: string;
  readonly body: string;
}

/**
 * Moves the payloads of a step that are too large for its two messages. Both
 * operations try again by themselves, while there is time, and then throw.
 * The message of the error says what happened and never holds the URL, a
 * field of the form, or the answer of the storage, because it is logged.
 */
export interface IStepPayloadTransport {
  /** The JSON text of the input, with the announced size and hash. */
  download(input: StoredStepInput): Promise<string>;
  upload(input: StepOutputUpload): Promise<void>;
}
