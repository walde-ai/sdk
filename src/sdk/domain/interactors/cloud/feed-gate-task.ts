import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { DEDICATED_RUNTIME_DEFAULTS } from '@/sdk/domain/entities/dedicated-runtime-rule';
import { FEED_GATE_TASK_KIND, FEED_GATE_TASK_NAME } from '@/sdk/domain/entities/feed-gate';
import { findGrantKind } from '@/sdk/domain/entities/grant/grant-kinds';
import type { CloudApiPermission, CloudFeedDescriptor, CloudFeedGateDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/** Every grant of every feed, with the capabilities of one resource merged, sorted by kind and then name. */
function mergedGrants(feeds: readonly CloudFeedDescriptor[]): CloudApiPermission[] {
  const merged = new Map<string, { kind: string; name: string; capabilities: Set<string> }>();
  for (const entry of feeds.flatMap((feed) => feed.permissions)) {
    const key = JSON.stringify([entry.kind, entry.name]);
    const grant = merged.get(key) ?? { kind: entry.kind, name: entry.name, capabilities: new Set<string>() };
    entry.capabilities.forEach((capability) => grant.capabilities.add(capability));
    merged.set(key, grant);
  }
  return [...merged.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, grant]) => ({
      kind: grant.kind,
      name: grant.name,
      // The order each kind lists its capabilities in, as a task's own grants have it.
      capabilities: (findGrantKind(grant.kind)?.capabilities ?? [...grant.capabilities].sort())
        .filter((capability) => grant.capabilities.has(capability)),
    }));
}

/**
 * The manifest entry of the gate: a task without a trigger, whose role may
 * do what the `authorize` methods of the project's feeds need. Its rule is
 * public because AppSync calls it, and it decides for each caller itself.
 * It always has a Lambda of its own.
 */
export function feedGateTaskOf(feeds: readonly CloudFeedDescriptor[]): CloudFeedGateDescriptor {
  return {
    name: FEED_GATE_TASK_NAME,
    kind: FEED_GATE_TASK_KIND,
    triggers: [],
    permissions: mergedGrants(feeds),
    auth: PUBLIC_CLOUD_API_AUTH_RULE,
    environment: [],
    runtime: { kind: 'dedicated', ...DEDICATED_RUNTIME_DEFAULTS },
  };
}
