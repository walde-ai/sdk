import { WaldeModel, type WaldeModelCapability } from './model-capability';

const FILE_VIEW = 'file-view';

/** A part of the built-in viewing of files that an agent cannot do without. It stands in `tools`, and adds no tool. */
export type WaldeFileViewRequirement = { readonly requirement: typeof FILE_VIEW; readonly of: WaldeModelCapability };

/**
 * The viewing of files by an agent. Listed in `tools`, a part of it is
 * required: a push to a model that lacks it is refused.
 *
 * It adds no tool. The agent of a workflow step opens the files of its case
 * with or without it, and a model that sees no images reads a line of text in
 * the place of each. An agent in a chat opens no files.
 */
export const WaldeFileView = Object.freeze({
  /** The agent has to see images. */
  images(): WaldeFileViewRequirement {
    return Object.freeze({ requirement: FILE_VIEW, of: WaldeModel.IMAGES });
  },
  /** The agent has to see the pages of PDF documents. No agent of a business opens a PDF yet, so this only refuses models. */
  pdfs(): WaldeFileViewRequirement {
    return Object.freeze({ requirement: FILE_VIEW, of: WaldeModel.PDFS });
  },
});

export function isWaldeFileViewRequirement(value: unknown): value is WaldeFileViewRequirement {
  return typeof value === 'object' && value !== null && (value as { readonly requirement?: unknown }).requirement === FILE_VIEW;
}
