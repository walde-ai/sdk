/**
 * What a completed cloud code deploy changed, as the platform counts it.
 * `tasksDeployed` counts every task the deploy applied, new or already
 * deployed; `tasksDeleted` the tasks that left the project. The authorizer
 * counts are the JWT authorizers of the site's HTTP API.
 */
export interface CloudDeployChanges {
  readonly tasksDeployed: number;
  readonly tasksDeleted: number;
  readonly storesCreated: number;
  readonly storesUpdated: number;
  readonly storesDeleted: number;
  readonly fileStoresCreated: number;
  readonly fileStoresUpdated: number;
  readonly fileStoresDeleted: number;
  readonly connectorsCreated: number;
  readonly connectorsUpdated: number;
  readonly connectorsDeleted: number;
  /** The tasks of agents the deploy created or changed. */
  readonly agentsDeployed: number;
  readonly agentsDeleted: number;
  readonly feedsCreated: number;
  readonly feedsDeleted: number;
  readonly userPoolsCreated: number;
  readonly userPoolsUpdated: number;
  readonly userPoolsDeleted: number;
  /** The workflows the deploy gave a new version. */
  readonly workflowsPublished: number;
  /** The workflows that left the project; their versions stay. */
  readonly workflowsRetired: number;
  /** The paths of case categories the project added. */
  readonly caseCategoriesAdded: number;
  /** The paths that left the project; the cases under them stay there. */
  readonly caseCategoriesRemoved: number;
  /** The WhatsApp templates with a text, in any language, that the deploy sent to Meta. */
  readonly whatsappTemplatesSubmitted: number;
  readonly authorizersCreated: number;
  readonly authorizersUpdated: number;
  readonly authorizersDeleted: number;
}

/** Every count `0`: the changes of a push whose deploy reported none. */
export const EMPTY_CLOUD_DEPLOY_CHANGES: CloudDeployChanges = Object.freeze({
  tasksDeployed: 0,
  tasksDeleted: 0,
  storesCreated: 0,
  storesUpdated: 0,
  storesDeleted: 0,
  fileStoresCreated: 0,
  fileStoresUpdated: 0,
  fileStoresDeleted: 0,
  connectorsCreated: 0,
  connectorsUpdated: 0,
  connectorsDeleted: 0,
  agentsDeployed: 0,
  agentsDeleted: 0,
  feedsCreated: 0,
  feedsDeleted: 0,
  userPoolsCreated: 0,
  userPoolsUpdated: 0,
  userPoolsDeleted: 0,
  workflowsPublished: 0,
  workflowsRetired: 0,
  caseCategoriesAdded: 0,
  caseCategoriesRemoved: 0,
  whatsappTemplatesSubmitted: 0,
  authorizersCreated: 0,
  authorizersUpdated: 0,
  authorizersDeleted: 0,
});

const PHRASES: ReadonlyArray<{ key: keyof CloudDeployChanges; singular: string; plural: string }> = [
  { key: 'tasksDeployed', singular: 'task deployed', plural: 'tasks deployed' },
  { key: 'tasksDeleted', singular: 'task deleted', plural: 'tasks deleted' },
  { key: 'storesCreated', singular: 'store created', plural: 'stores created' },
  { key: 'storesUpdated', singular: 'store updated', plural: 'stores updated' },
  { key: 'storesDeleted', singular: 'store deleted', plural: 'stores deleted' },
  { key: 'fileStoresCreated', singular: 'file store created', plural: 'file stores created' },
  { key: 'fileStoresUpdated', singular: 'file store updated', plural: 'file stores updated' },
  { key: 'fileStoresDeleted', singular: 'file store deleted', plural: 'file stores deleted' },
  { key: 'connectorsCreated', singular: 'connector created', plural: 'connectors created' },
  { key: 'connectorsUpdated', singular: 'connector updated', plural: 'connectors updated' },
  { key: 'connectorsDeleted', singular: 'connector deleted', plural: 'connectors deleted' },
  { key: 'agentsDeployed', singular: 'agent deployed', plural: 'agents deployed' },
  { key: 'agentsDeleted', singular: 'agent deleted', plural: 'agents deleted' },
  { key: 'feedsCreated', singular: 'feed created', plural: 'feeds created' },
  { key: 'feedsDeleted', singular: 'feed deleted', plural: 'feeds deleted' },
  { key: 'userPoolsCreated', singular: 'user pool created', plural: 'user pools created' },
  { key: 'userPoolsUpdated', singular: 'user pool updated', plural: 'user pools updated' },
  { key: 'userPoolsDeleted', singular: 'user pool deleted', plural: 'user pools deleted' },
  { key: 'workflowsPublished', singular: 'workflow published', plural: 'workflows published' },
  { key: 'workflowsRetired', singular: 'workflow retired', plural: 'workflows retired' },
  { key: 'caseCategoriesAdded', singular: 'case category added', plural: 'case categories added' },
  { key: 'caseCategoriesRemoved', singular: 'case category removed', plural: 'case categories removed' },
  { key: 'whatsappTemplatesSubmitted', singular: 'WhatsApp template sent to Meta for review', plural: 'WhatsApp templates sent to Meta for review' },
];

/**
 * One line naming what a deploy changed: the non-zero counts of tasks,
 * stores, file stores, connectors, agents, feeds, user pools, workflows,
 * case categories and WhatsApp templates in that order, joined with ` · `
 * (`4 tasks deployed · 1 store created · 1 file store created`), or
 * `no resource changes` when all of them are zero. The authorizer counts are
 * not named.
 */
export function renderCloudDeployChanges(changes: CloudDeployChanges): string {
  const parts = PHRASES
    .filter(({ key }) => changes[key] > 0)
    .map(({ key, singular, plural }) => `${changes[key]} ${changes[key] === 1 ? singular : plural}`);
  return parts.length === 0 ? 'no resource changes' : parts.join(' · ');
}

/** The keys of every count, in the order of `CloudDeployChanges`. */
const CHANGE_KEYS: readonly (keyof CloudDeployChanges)[] = Object.freeze(Object.keys(EMPTY_CLOUD_DEPLOY_CHANGES) as (keyof CloudDeployChanges)[]);

function readCount(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d{1,15}$/.test(value)) {
    return Number(value);
  }
  return 0;
}

/**
 * The changes of a deploy as the deploy routes answer them: every count a
 * non-negative integer, or a decimal string of one. A count the platform
 * omits, as a platform older than the count does, or sends in any other
 * shape reads as `0`.
 */
export function cloudDeployChangesFromWire(wire: Readonly<Record<string, unknown>>): CloudDeployChanges {
  const changes: Record<string, number> = {};
  for (const key of CHANGE_KEYS) {
    changes[key] = readCount(wire[key]);
  }
  return changes as unknown as CloudDeployChanges;
}
