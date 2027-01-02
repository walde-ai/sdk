/** A file that the agent of the run may open, with its contents. */
export interface WaldeToolFile {
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

/** A file that a tool makes for the agent. */
export interface NewWaldeToolFile {
  /** 1 to 255 bytes without a slash, such as `report.pdf`. */
  readonly name: string;
  /** Such as `application/pdf`. */
  readonly contentType: string;
  /** The contents, 1 byte to 20 MiB. A text is stored in UTF-8. */
  readonly body: Uint8Array | string;
}

/**
 * The files of the agent's run: `this.context.files`. A refusal, such as an
 * id that the run does not have, throws a `WaldeToolError` with a sentence
 * that the model can act on, so a handler need not catch it.
 */
export interface WaldeToolFiles {
  /** Reads a file into memory. It opens what the agent opens with `view_file`: the files of its case, those that its person sent, and those that its tools added. */
  open(id: string): Promise<WaldeToolFile>;
  /** Stores a file and answers its id, by which the agent opens it with `view_file`. The tools of a run add at most 20. */
  add(file: NewWaldeToolFile): Promise<{ readonly id: string }>;
}
