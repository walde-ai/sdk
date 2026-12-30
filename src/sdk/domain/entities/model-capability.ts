/**
 * What a tool, or the built-in viewing of files, can need of the model. A tool
 * that only returns text needs none of them.
 */
export const WaldeModel = Object.freeze({
  /** The model sees images. */
  IMAGES: 'images',
  /** The model reads PDF documents with their layout. */
  PDFS: 'pdfs',
} as const);

/** One of the constants of `WaldeModel`. */
export type WaldeModelCapability = (typeof WaldeModel)[keyof typeof WaldeModel];

/** Every capability, in the order in which a list of them is written. */
export const WALDE_MODEL_CAPABILITIES: readonly WaldeModelCapability[] = Object.freeze(Object.values(WaldeModel));

export function isWaldeModelCapability(value: unknown): value is WaldeModelCapability {
  return (WALDE_MODEL_CAPABILITIES as readonly unknown[]).includes(value);
}

/** What an agent needs of its model for one of its tools, as the manifest carries it. */
export interface AgentModelNeed {
  /** The name the model sees; null for the built-in viewing of files. */
  readonly tool: string | null;
  readonly needs: readonly WaldeModelCapability[];
  /** Whether the agent cannot run without it. */
  readonly required: boolean;
  /** The step that adds it; null for what the agent has itself. */
  readonly step: string | null;
}
