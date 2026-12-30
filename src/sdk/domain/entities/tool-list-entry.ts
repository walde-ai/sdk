import { type WaldeFileViewRequirement, isWaldeFileViewRequirement } from './file-view';
import { type WaldePlatformTool, isWaldePlatformTool } from './inbox';
import { type WaldeOptionalTool, type WaldeToolClass, isWaldeOptionalTool, isWaldeToolClass } from './tool';

/** What the `tools` of an agent, a skill or a step can list. */
export type WaldeToolListEntry = WaldeToolClass | WaldeOptionalTool | WaldePlatformTool | WaldeFileViewRequirement;

/** Whether a declared value is a list that holds nothing else. */
export function isToolList(declared: unknown): declared is readonly WaldeToolListEntry[] {
  return Array.isArray(declared)
    && declared.every((entry) => isWaldeToolClass(entry) || isWaldeOptionalTool(entry) || isWaldePlatformTool(entry) || isWaldeFileViewRequirement(entry));
}
