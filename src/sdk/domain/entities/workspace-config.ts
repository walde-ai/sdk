/**
 * Represents workspace configuration stored in walde.json (legacy format)
 */
export class WorkspaceConfig {
  constructor(
    public readonly siteId: string,
    public readonly paths: { content: string; ui: string; assets: string },
    public readonly stage?: string
  ) {}
}

/**
 * UI build and deployment configuration for a project workspace
 */
export interface WorkspaceUiConfig {
  buildCommand: string | null;
  workingDirectory: string;
  distFolder: string;
}

/**
 * The legacy content-paths block a `walde.json` written before the
 * content-folder removal may still carry. No longer part of the workspace
 * configuration: content is managed through the hub, the CLI publish
 * commands, or the SDK — never through a repository folder.
 */
export interface LegacyWorkspaceContentConfig {
  contentPath: string;
  assetsPath: string;
}

/**
 * Represents project-based workspace configuration stored in walde.json (apiVersion 2026-04-14).
 * The configuration concerns the UI build and the project only: there is no
 * content block (a legacy `walde.json` still carrying one loads normally,
 * the block ignored).
 */
export class ProjectWorkspaceConfig {
  constructor(
    public readonly projectId: string,
    public readonly ui: WorkspaceUiConfig
  ) {}
}

/**
 * Minimal project workspace configuration containing only the project identifier.
 *
 * Serialised as a two-field walde.json by `walde create project`. The full
 * `ProjectWorkspaceConfig` (with the `ui` block) is added later by
 * `walde init`.
 */
export class MinimalProjectWorkspaceConfig {
  constructor(
    public readonly projectId: string
  ) {}
}
