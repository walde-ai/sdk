/**
 * What a member of an account can be permitted to do, one permission for each
 * operation on each kind of resource, named `resource:verb`. The lists follow
 * those of the platform, and a test of `packages/api` compares the two.
 */
interface PermissionEntry {
  readonly name: `${string}:${string}`;
  /** What it allows, in words for a person. */
  readonly text: string;
  /** The heading that it stands under. */
  readonly section: string;
  /** What is given together with it, and goes only after it. */
  readonly needs: readonly string[];
}

interface ProjectPermissionEntry extends PermissionEntry {
  /** The roles that hold it. */
  readonly roles: readonly ProjectRole[];
}

/** The named sets of project permissions, each with everything that the one before it holds. */
export const PROJECT_ROLES = ['viewer', 'editor', 'developer', 'admin'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

const VIEWER_AND_UP = PROJECT_ROLES;
const EDITOR_AND_UP = ['editor', 'developer', 'admin'] as const;
const DEVELOPER_AND_UP = ['developer', 'admin'] as const;
const ADMIN = ['admin'] as const;

/** What a member can hold on a project. */
export const PROJECT_PERMISSIONS = [
  { name: 'post:read', text: 'View posts', section: 'Content', roles: VIEWER_AND_UP, needs: [] },
  { name: 'post:create', text: 'Create and publish posts', section: 'Content', roles: EDITOR_AND_UP, needs: ['post:read'] },
  { name: 'post:update', text: 'Edit and publish posts', section: 'Content', roles: EDITOR_AND_UP, needs: ['post:read'] },
  { name: 'post:delete', text: 'Delete posts', section: 'Content', roles: EDITOR_AND_UP, needs: ['post:read'] },
  { name: 'post:restore', text: 'Restore deleted posts', section: 'Content', roles: EDITOR_AND_UP, needs: ['post:read'] },
  { name: 'format:read', text: 'View formats', section: 'Content', roles: VIEWER_AND_UP, needs: [] },
  { name: 'format:create', text: 'Create formats', section: 'Content', roles: DEVELOPER_AND_UP, needs: ['format:read'] },
  { name: 'format:update', text: 'Edit formats', section: 'Content', roles: DEVELOPER_AND_UP, needs: ['format:read'] },
  { name: 'format:delete', text: 'Delete formats', section: 'Content', roles: DEVELOPER_AND_UP, needs: ['format:read'] },
  { name: 'asset:write', text: 'Upload, rename, and delete assets', section: 'Content', roles: EDITOR_AND_UP, needs: [] },
  { name: 'cache:clear', text: 'Clear the site cache', section: 'Content', roles: EDITOR_AND_UP, needs: [] },

  { name: 'brief:read', text: 'View briefs', section: 'Planning', roles: VIEWER_AND_UP, needs: [] },
  { name: 'brief:create', text: 'Create briefs', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['brief:read'] },
  { name: 'brief:update', text: 'Edit, finalize, and archive briefs', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['brief:read'] },
  { name: 'brief:comment', text: 'Comment on briefs', section: 'Planning', roles: EDITOR_AND_UP, needs: ['brief:read'] },
  { name: 'estimate:read', text: 'View estimates', section: 'Planning', roles: VIEWER_AND_UP, needs: [] },
  { name: 'estimate:create', text: 'Create estimates', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['estimate:read'] },
  { name: 'estimate:update', text: 'Edit and archive estimates', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['estimate:read'] },
  { name: 'estimate:comment', text: 'Comment on estimates', section: 'Planning', roles: EDITOR_AND_UP, needs: ['estimate:read'] },
  { name: 'estimate:share', text: 'Manage public links', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['estimate:read'] },
  { name: 'knowledge:read', text: 'View the knowledge base', section: 'Planning', roles: VIEWER_AND_UP, needs: [] },
  { name: 'knowledge:add', text: 'Add documents', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['knowledge:read'] },
  { name: 'knowledge:remove', text: 'Remove documents', section: 'Planning', roles: DEVELOPER_AND_UP, needs: ['knowledge:read'] },

  { name: 'chat:use', text: "Chat with Walde's agents", section: 'Agents', roles: DEVELOPER_AND_UP, needs: ['code:read'] },
  { name: 'agent:run', text: 'Start and cancel agent runs', section: 'Agents', roles: DEVELOPER_AND_UP, needs: ['brief:read', 'code:read'] },
  { name: 'siteAgent:read', text: 'View the agents of a site', section: 'Agents', roles: EDITOR_AND_UP, needs: [] },
  { name: 'siteAgent:chat', text: 'Chat with the agents of a site', section: 'Agents', roles: EDITOR_AND_UP, needs: ['siteAgent:read'] },
  { name: 'siteAgent:setValues', text: 'Set the bound values of a chat', section: 'Agents', roles: ADMIN, needs: ['siteAgent:read', 'siteAgent:chat'] },

  { name: 'case:read', text: 'View cases', section: 'Cases', roles: EDITOR_AND_UP, needs: [] },
  { name: 'case:comment', text: 'Comment on cases', section: 'Cases', roles: EDITOR_AND_UP, needs: ['case:read'] },
  { name: 'case:removeComment', text: 'Remove comments of other people', section: 'Cases', roles: ADMIN, needs: ['case:read'] },
  { name: 'case:update', text: 'Edit cases, their status, and their files', section: 'Cases', roles: ADMIN, needs: ['case:read'] },
  { name: 'case:assign', text: 'Take and assign cases', section: 'Cases', roles: ADMIN, needs: ['case:read'] },
  { name: 'case:close', text: 'Resolve and reopen cases', section: 'Cases', roles: ADMIN, needs: ['case:read', 'run:cancel'] },
  { name: 'case:delete', text: 'Delete cases', section: 'Cases', roles: ADMIN, needs: ['case:read'] },
  { name: 'transcript:read', text: 'Read what agents said and did in cases', section: 'Cases', roles: ADMIN, needs: ['run:read'] },
  { name: 'connectorCall:read', text: 'Read what agents sent to and got from other services', section: 'Cases', roles: ADMIN, needs: ['run:read'] },

  { name: 'workflow:read', text: 'View workflows', section: 'Workflows', roles: VIEWER_AND_UP, needs: [] },
  { name: 'workflow:request', text: 'Ask an agent to start a workflow', section: 'Workflows', roles: EDITOR_AND_UP, needs: ['workflow:read'] },
  { name: 'run:read', text: 'View runs and the data of their steps', section: 'Workflows', roles: EDITOR_AND_UP, needs: ['case:read'] },
  { name: 'run:start', text: 'Start runs', section: 'Workflows', roles: ADMIN, needs: ['run:read', 'workflow:read'] },
  { name: 'run:pause', text: 'Pause and resume runs', section: 'Workflows', roles: ADMIN, needs: ['run:read'] },
  { name: 'run:cancel', text: 'Cancel runs', section: 'Workflows', roles: ADMIN, needs: ['run:read'] },
  { name: 'run:restore', text: 'Restore runs and move them to a newer version', section: 'Workflows', roles: ADMIN, needs: ['run:read'] },

  { name: 'code:read', text: 'Pull code', section: 'Code and deploys', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'code:push', text: 'Push code and deploy', section: 'Code and deploys', roles: DEVELOPER_AND_UP, needs: ['code:read'] },
  { name: 'change:read', text: 'View changes', section: 'Code and deploys', roles: VIEWER_AND_UP, needs: [] },
  { name: 'deployment:read', text: 'View deploys', section: 'Code and deploys', roles: VIEWER_AND_UP, needs: [] },
  { name: 'deployment:start', text: 'Deploy or roll back a stage', section: 'Code and deploys', roles: DEVELOPER_AND_UP, needs: ['deployment:read', 'change:read'] },
  { name: 'frontend:read', text: 'View frontends', section: 'Code and deploys', roles: VIEWER_AND_UP, needs: [] },
  { name: 'frontend:deploy', text: 'Deploy frontends', section: 'Code and deploys', roles: DEVELOPER_AND_UP, needs: ['frontend:read'] },
  { name: 'cloudCode:read', text: 'View cloud code deploys', section: 'Code and deploys', roles: VIEWER_AND_UP, needs: [] },
  { name: 'cloudCode:deploy', text: 'Deploy cloud code', section: 'Code and deploys', roles: DEVELOPER_AND_UP, needs: ['cloudCode:read'] },
  { name: 'taskError:read', text: 'View cloud code errors', section: 'Code and deploys', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'version:read', text: 'View task versions and their blocks', section: 'Code and deploys', roles: VIEWER_AND_UP, needs: [] },
  { name: 'version:block', text: 'Block and unblock task versions', section: 'Code and deploys', roles: ADMIN, needs: ['version:read'] },

  { name: 'project:delete', text: 'Delete the project', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'stage:add', text: 'Add stages', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'stage:update', text: 'Edit stages', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'stage:remove', text: 'Remove stages', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'site:reprovision', text: 'Reprovision sites', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'site:delete', text: 'Delete sites', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'language:update', text: 'Change the primary language', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'domain:add', text: 'Add domains', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'domain:connect', text: 'Connect verified domains', section: 'Sites and project', roles: ADMIN, needs: [] },
  { name: 'github:read', text: 'View the GitHub connection', section: 'Sites and project', roles: VIEWER_AND_UP, needs: [] },
  { name: 'github:connect', text: 'Connect a repository', section: 'Sites and project', roles: ADMIN, needs: ['github:read'] },
  { name: 'github:sync', text: 'Sync with GitHub', section: 'Sites and project', roles: DEVELOPER_AND_UP, needs: ['github:read'] },
  { name: 'github:replace', text: "Overwrite GitHub with Walde's version", section: 'Sites and project', roles: ADMIN, needs: ['github:read'] },
  { name: 'github:disconnect', text: 'Disconnect the repository', section: 'Sites and project', roles: ADMIN, needs: ['github:read'] },
  { name: 'whatsapp:read', text: 'View the WhatsApp numbers of stages', section: 'Sites and project', roles: VIEWER_AND_UP, needs: [] },
  { name: 'whatsapp:assign', text: 'Assign WhatsApp numbers to stages', section: 'Sites and project', roles: ADMIN, needs: ['whatsapp:read'] },
  { name: 'stripe:read', text: 'View the Stripe accounts of stages', section: 'Sites and project', roles: VIEWER_AND_UP, needs: [] },
  { name: 'stripe:assign', text: 'Assign Stripe accounts to stages', section: 'Sites and project', roles: ADMIN, needs: ['stripe:read'] },

  { name: 'variable:read', text: 'View variables and values', section: 'Environment', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'variable:set', text: 'Set variables', section: 'Environment', roles: DEVELOPER_AND_UP, needs: ['variable:read'] },
  { name: 'variable:delete', text: 'Clear variables', section: 'Environment', roles: DEVELOPER_AND_UP, needs: ['variable:read'] },
  { name: 'secret:read', text: 'View secret names', section: 'Environment', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'secret:set', text: 'Set secrets', section: 'Environment', roles: DEVELOPER_AND_UP, needs: ['secret:read'] },
  { name: 'secret:delete', text: 'Clear secrets', section: 'Environment', roles: DEVELOPER_AND_UP, needs: ['secret:read'] },
  { name: 'environment:propagate', text: 'Reapply the environment', section: 'Environment', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'encryptionKey:rotate', text: 'Rotate the encryption key', section: 'Environment', roles: ADMIN, needs: [] },

  { name: 'store:read', text: 'View stores and items', section: 'Data', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'store:write', text: 'Create and edit items', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['store:read'] },
  { name: 'store:delete', text: 'Delete items', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['store:read'] },
  { name: 'file:read', text: 'View and download files', section: 'Data', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'file:upload', text: 'Upload files', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['file:read'] },
  { name: 'file:delete', text: 'Delete files', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['file:read'] },
  { name: 'feed:read', text: 'View feeds', section: 'Data', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'chart:read', text: 'View charts of accounts', section: 'Data', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'chart:create', text: 'Add accounts', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['chart:read'] },
  { name: 'chart:update', text: 'Edit accounts', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['chart:read'] },
  { name: 'chart:deactivate', text: 'Deactivate and reactivate accounts', section: 'Data', roles: DEVELOPER_AND_UP, needs: ['chart:read'] },
  { name: 'ledger:read', text: 'View entries and balances', section: 'Data', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'ledger:post', text: 'Post entries', section: 'Data', roles: ADMIN, needs: ['ledger:read'] },
  { name: 'ledger:reverse', text: 'Reverse entries', section: 'Data', roles: ADMIN, needs: ['ledger:read'] },

  { name: 'userPool:read', text: 'View user pools', section: 'Site users', roles: DEVELOPER_AND_UP, needs: [] },
  { name: 'siteUser:read', text: 'View site users', section: 'Site users', roles: DEVELOPER_AND_UP, needs: ['userPool:read'] },
  { name: 'siteUser:create', text: 'Create site users', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
  { name: 'siteUser:update', text: 'Edit site users', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
  { name: 'siteUser:setGroups', text: 'Manage groups', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
  { name: 'siteUser:disable', text: 'Disable and enable site users', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
  { name: 'siteUser:resetPassword', text: 'Reset passwords', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
  { name: 'siteUser:delete', text: 'Delete site users', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
  { name: 'siteUser:linkAccounts', text: 'Link WhatsApp and Telegram accounts', section: 'Site users', roles: ADMIN, needs: ['siteUser:read'] },
] as const satisfies readonly ProjectPermissionEntry[];

/** What a member can hold on the account. These are given one by one, and no role has them. */
export const ACCOUNT_PERMISSIONS = [
  { name: 'member:read', text: 'View members', section: 'Members', needs: [] },
  { name: 'member:invite', text: 'Invite members', section: 'Members', needs: ['member:read'] },
  { name: 'member:update', text: 'Edit member permissions', section: 'Members', needs: ['member:read'] },
  { name: 'member:remove', text: 'Remove members', section: 'Members', needs: ['member:read'] },

  { name: 'project:create', text: 'Create projects', section: 'Projects', needs: ['site:create'] },
  { name: 'site:create', text: 'Create sites', section: 'Projects', needs: [] },

  { name: 'githubAccount:read', text: 'View GitHub accounts', section: 'GitHub accounts', needs: [] },
  { name: 'githubAccount:connect', text: 'Connect GitHub accounts', section: 'GitHub accounts', needs: ['githubAccount:read'] },

  { name: 'whatsappNumber:read', text: 'View WhatsApp numbers', section: 'WhatsApp numbers', needs: [] },
  { name: 'whatsappNumber:connect', text: 'Connect WhatsApp numbers and read their PIN', section: 'WhatsApp numbers', needs: ['whatsappNumber:read'] },
  { name: 'whatsappNumber:remove', text: 'Remove WhatsApp numbers', section: 'WhatsApp numbers', needs: ['whatsappNumber:read'] },

  { name: 'stripeAccount:read', text: 'View Stripe accounts', section: 'Stripe accounts', needs: [] },
  { name: 'stripeAccount:connect', text: 'Connect Stripe accounts and replace their keys', section: 'Stripe accounts', needs: ['stripeAccount:read'] },
  { name: 'stripeAccount:disconnect', text: 'Disconnect Stripe accounts', section: 'Stripe accounts', needs: ['stripeAccount:read'] },

  { name: 'usage:read', text: 'View usage', section: 'Usage and billing', needs: [] },
  { name: 'plan:read', text: 'View plan and balance', section: 'Usage and billing', needs: [] },
  { name: 'plan:change', text: 'Change the plan', section: 'Usage and billing', needs: ['plan:read'] },
  { name: 'credits:buy', text: 'Buy credits', section: 'Usage and billing', needs: ['plan:read'] },
  { name: 'autoTopUp:update', text: 'Edit automatic top-up', section: 'Usage and billing', needs: ['plan:read'] },
  { name: 'paymentMethod:update', text: 'Change the card', section: 'Usage and billing', needs: ['plan:read'] },
  { name: 'invoice:read', text: 'View and download invoices', section: 'Usage and billing', needs: [] },
  { name: 'invoice:pay', text: 'Pay outstanding invoices', section: 'Usage and billing', needs: ['invoice:read'] },
  { name: 'billingDetails:read', text: 'View billing details', section: 'Usage and billing', needs: [] },
  { name: 'billingDetails:update', text: 'Edit billing details', section: 'Usage and billing', needs: ['billingDetails:read'] },
] as const satisfies readonly PermissionEntry[];

export type ProjectPermission = (typeof PROJECT_PERMISSIONS)[number]['name'];
export type AccountPermission = (typeof ACCOUNT_PERMISSIONS)[number]['name'];

const NEEDS: ReadonlyMap<string, readonly string[]> = new Map([...PROJECT_PERMISSIONS, ...ACCOUNT_PERMISSIONS].map(({ name, needs }) => [name, needs]));

/**
 * What is left of `held` without the `taken` permissions and without those that
 * need one of them. A permission that this version does not know stays, unless
 * it is taken by name.
 */
export function withoutPermissions({ held, taken }: { readonly held: readonly string[]; readonly taken: readonly string[] }): readonly string[] {
  const isGone = (name: string): boolean => taken.includes(name) || (NEEDS.get(name) ?? []).some(isGone);
  return held.filter((name) => !isGone(name));
}
