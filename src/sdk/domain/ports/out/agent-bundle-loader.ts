export type AgentBundleLoad =
  | { readonly kind: 'loaded' }
  /** The bundle threw, ended its process, or took too long. */
  | { readonly kind: 'failed'; readonly reason: string }
  /** Its code read more of a connector than the class has in a bundle, also where it caught the error. */
  | { readonly kind: 'connector-misused'; readonly reason: string };

/** Loads the bundle of an agent's task as its container does: outside the project, and without the environment of the push. */
export interface IAgentBundleLoader {
  load(bundle: Uint8Array): Promise<AgentBundleLoad>;
}
