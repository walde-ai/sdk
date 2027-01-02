import type { UnreadCloudDirectory } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { DEPLOY_MANIFEST_API_VERSION, type DeployManifestApiVersion, MODEL_NEEDS_MANIFEST_API_VERSION } from '@/sdk/domain/ports/out/deploy-bucket-uploader';

/** For each directory, the last manifest version that does not carry what it declares; the oldest first. */
const LAST_VERSION_WITHOUT: ReadonlyArray<readonly [UnreadCloudDirectory, DeployManifestApiVersion]> = Object.freeze([
  ['feeds', '2026-12-21'],
  ['workflows', '2026-12-23'],
  ['connectors', '2026-12-24'],
  ['agents', '2026-12-26'],
  ['cases', '2026-12-27'],
  ['steps', '2026-12-30'],
  ['templates', '2027-01-10'],
]);

/**
 * The manifest version of a push that left directories unread. An empty list
 * in the current version asks the platform to remove what the site has, and
 * an SDK that cannot read a kind of resource cannot ask for that. In a version
 * older than the kind, the platform refuses the push of a site that has
 * feeds, workflows, connectors, agents, agent steps, or callback steps, and
 * keeps the case categories. It reads no WhatsApp templates from such a
 * version, which looks the same as a project without any, so a deploy that
 * removes templates must look at the version first. Whatever else came after
 * that version is unknown to the SDK too, so the push loses nothing by it.
 * A push whose agents need something of their model comes from an SDK that
 * reads every directory but `templates`, and is never written below
 * `MODEL_NEEDS_MANIFEST_API_VERSION`, because every older version refuses the
 * needs: it is then written in that version, which reads as a project without
 * templates.
 */
export function deployManifestApiVersionFor({ unread, hasModelNeeds }: { readonly unread: readonly UnreadCloudDirectory[]; readonly hasModelNeeds: boolean }): DeployManifestApiVersion {
  const without = LAST_VERSION_WITHOUT.find(([directory]) => unread.includes(directory))?.[1];
  if (without === undefined) {
    return DEPLOY_MANIFEST_API_VERSION;
  }
  return hasModelNeeds && without < MODEL_NEEDS_MANIFEST_API_VERSION ? MODEL_NEEDS_MANIFEST_API_VERSION : without;
}
