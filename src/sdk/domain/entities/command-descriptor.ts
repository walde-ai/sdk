/**
 * The operation names carried by mediated command descriptors. These names are
 * permanent wire vocabulary: once a command op crosses a mediation boundary
 * (e.g. a service worker message plane) it is protocol, additive-only forever.
 * Renaming a mediable future's command op is a protocol break, not a refactor.
 */
export type CommandOperation =
  | 'chats.list'
  | 'chats.get'
  | 'projects.list'
  | 'briefs.list'
  | 'briefs.get'
  | 'estimates.list'
  | 'estimates.get'
  | 'content.list'
  | 'formats.list'
  | 'sites.get'
  | 'open-items.list';

/**
 * A serialized, structured-cloneable description of one SDK read operation,
 * emitted by a mediable future's `dehydrate()` and reconstructed by the
 * SDK's hydration entry point. Params must be plain structured-clone-safe
 * data.
 */
export interface CommandDescriptor {
  op: CommandOperation;
  params: Record<string, unknown>;
}
