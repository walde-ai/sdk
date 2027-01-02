import { gunzipSync } from 'zlib';
import { describe, expect, it } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { AgentModelNeed } from '@/sdk/domain/entities/model-capability';
import type { CloudTaskDescriptor, UnreadCloudDirectory } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { DeployBucketS3Uploader, UPLOAD_CONCURRENCY } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { DEPLOY_MANIFEST_API_VERSION, MODEL_NEEDS_MANIFEST_API_VERSION, type DeployManifest } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { WaldeSystemError } from '@/sdk/domain/errors';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';

interface CapturedPut {
  Bucket: string;
  Key: string;
  Body: unknown;
  ContentType?: string;
}

function capturingS3ClientFactory(): { factory: { createS3Client: () => unknown }; puts: CapturedPut[] } {
  const puts: CapturedPut[] = [];
  const client = {
    send: async (command: { input: CapturedPut }): Promise<{ ETag: string }> => {
      puts.push(command.input);
      return { ETag: `etag-${puts.length}` };
    },
  };
  return { factory: { createS3Client: (): unknown => client }, puts };
}

/** What the push writes for a task that declares no runtime. */
const DEFAULT_RUNTIME = { kind: 'dedicated' as const, memoryMb: 512, timeoutSeconds: 30 };

const CREDENTIALS: DeployBucketCredentials = {
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sessionToken: 'st',
  bucketName: 'site-1-deploy',
  region: 'eu-central-1',
  bundleEncodings: ['raw'],
};

const GZIP_CREDENTIALS: DeployBucketCredentials = { ...CREDENTIALS, bundleEncodings: ['raw', 'gzip'] };

function bundle(name: string, lambdaName: string): CloudTaskBundle {
  return { name, lambdaName, hash: `sha256:${name}`, bundle: bundleContentsOf(`// ${name}`), sharedLambda: false, sourceFilePaths: [], builtinImports: [] };
}

/** A bundle whose bytes compress, as an esbuild output does. */
function largeBundle(name: string): CloudTaskBundle {
  const code = `// ${name}\n${'module.exports.answer = function answer() { return 42; };\n'.repeat(200)}`;
  return { name, lambdaName: `site-1-${name}`, hash: `sha256:${name}`, bundle: bundleContentsOf(code), sharedLambda: false, sourceFilePaths: [], builtinImports: [] };
}

function apiDescriptor(name: string) {
  return { name, kind: 'api' as const, triggers: [{ kind: 'http-api' as const, routeName: name }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, runtime: DEFAULT_RUNTIME };
}

/**
 * A client whose PUTs answer after a delay, recording when each starts and
 * resolves and how many are in flight at once.
 */
function delayedS3ClientFactory(): {
  factory: { createS3Client: () => unknown };
  events: string[];
  maxInFlight: () => number;
} {
  const events: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let calls = 0;
  const client = {
    send: async (command: { input: CapturedPut }): Promise<{ ETag: string }> => {
      calls += 1;
      const call = calls;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start:${command.input.Key}`);
      await new Promise((resolve) => setTimeout(resolve, 5 + ((call * 7) % 11)));
      inFlight -= 1;
      events.push(`resolved:${command.input.Key}`);
      return { ETag: `etag-${call}` };
    },
  };
  return { factory: { createS3Client: (): unknown => client }, events, maxInFlight: () => maxInFlight };
}

function manifestOf(puts: CapturedPut[]): DeployManifest {
  const manifestPut = puts.find((put) => put.Key === 'deploy-manifest.json');
  if (!manifestPut) {
    throw new Error('no manifest was uploaded');
  }
  return JSON.parse(manifestPut.Body as string) as DeployManifest;
}

const TEMPLATE = {
  name: 'order-ready', category: 'UTILITY', variables: [{ name: 'order', example: '4821' }], bodies: [{ language: 'en', body: 'Your order {{order}} is ready.' }],
};

describe('DeployBucketS3Uploader', () => {
  it('writes the bundles unchanged and the current manifest carrying the case categories in the project\'s order, the step contracts, the connectors, the agents, the workflows, the feeds and the file stores sorted by name, the ledgers, the charts, the store sort keys and indexes, kind, triggers, permissions, auth and pool federation settings without read/write or exportComplete', async () => {
    const captured = capturingS3ClientFactory();
    const uploader = new DeployBucketS3Uploader(captured.factory as never);
    const leadSchema = {
      currentVersion: '2026-12-05',
      versionCount: 2,
      jsonSchema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { email: { type: 'string' } },
        required: ['email'],
        additionalProperties: false,
      },
    };

    const result = await uploader.upload({
      bundles: [bundle('contact-form', 'site-1-1a2b3c4d'), bundle('greet-api', 'site-1-5e6f7a8b')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(['contact-form']),
      caseCategories: ['orders/new', 'orders', 'complaints'],
      whatsappTemplates: [TEMPLATE],
      charts: [{ name: 'italian-gaap', terminationProtection: true, properties: { version: '2026-12-19', jsonSchema: { type: 'object' }, complete: false } }],
      ledgers: [{ name: 'budget', chart: 'italian-gaap', terminationProtection: false }, { name: 'books', chart: 'italian-gaap', terminationProtection: true }],
      files: [
        { name: 'invoices', access: 'private', accept: ['application/pdf'], maxSizeBytes: 26214400, terminationProtection: true },
        { name: 'avatars', access: 'private', accept: ['image/*'], maxSizeBytes: 10485760, terminationProtection: false },
      ],
      feeds: [
        { name: 'order-status', auth: { mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] }, parameters: true, check: 'method', permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }] },
        { name: 'announcements', auth: PUBLIC_CLOUD_API_AUTH_RULE, parameters: false, check: 'none', permissions: [] },
      ],
      stores: [
        {
          name: 'leads',
          partitionKey: 'email',
          sortKey: 'receivedAt',
          indexes: [{ name: 'bySource', partitionKey: 'source', sortKey: '' }],
          terminationProtection: true,
          schema: leadSchema,
          exportComplete: false,
        },
      ],
      connectors: [],
      userPools: [
        {
          name: 'users',
          default: true,
          selfSignUp: true,
          groups: [{ name: 'admin', terminationProtection: true }],
          attributes: [{ name: 'plan', type: 'string', required: false }],
          passwordPolicy: {
            minimumLength: 8,
            requireUppercase: true,
            requireLowercase: true,
            requireNumbers: true,
            requireSymbols: false,
          },
          mfa: 'optional',
          terminationProtection: true,
          identityProviders: [
            { kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' },
          ],
          oauthCallbackPath: '/members/callback',
        },
      ],
      tasks: [
        {
          name: 'contact-form',
          kind: 'api',
          triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
          permissions: [{ kind: 'ledger', name: 'books', capabilities: ['read', 'post'] }, { kind: 'store', name: 'leads', capabilities: ['read', 'write'] }],
          auth: PUBLIC_CLOUD_API_AUTH_RULE,
          environment: [
            { name: 'STRIPE_KEY', kind: 'secret', required: true },
            { name: 'API_URL', kind: 'variable', required: false },
          ],
          runtime: DEFAULT_RUNTIME,
        },
        {
          name: 'greet-api',
          kind: 'api',
          triggers: [{ kind: 'http-api', routeName: 'greet-api' }],
          permissions: [],
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'groups-any', values: ['admin'] }],
          },
          runtime: { kind: 'dedicated', memoryMb: 1024, timeoutSeconds: 20 },
        },
      ],
    });

    expect(result.manifestEtag).toBe('etag-3');
    expect(captured.puts.map((put) => put.Key)).toEqual([
      'lambdas/contact-form/bundle.js',
      'lambdas/greet-api/bundle.js',
      'deploy-manifest.json',
    ]);
    expect(captured.puts[0].Body).toBeInstanceOf(Uint8Array);
    expect(captured.puts[0].ContentType).toBe('application/javascript');

    const manifest = manifestOf(captured.puts);
    expect(manifest).toEqual({
      apiVersion: '2027-01-12',
      agents: [],
      workflows: [],
      caseCategories: ['orders/new', 'orders', 'complaints'],
      whatsappTemplates: [TEMPLATE],
      runtimes: [
        { kind: 'dedicated', tasks: ['contact-form'], memoryMb: 512, timeoutSeconds: 30 },
        { kind: 'dedicated', tasks: ['greet-api'], memoryMb: 1024, timeoutSeconds: 20 },
      ],
      feeds: [
        { name: 'announcements', auth: PUBLIC_CLOUD_API_AUTH_RULE, parameters: false, check: 'none' },
        { name: 'order-status', auth: { mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] }, parameters: true, check: 'method' },
      ],
      files: [
        { name: 'avatars', access: 'private', accept: ['image/*'], maxSizeBytes: 10485760, terminationProtection: false },
        { name: 'invoices', access: 'private', accept: ['application/pdf'], maxSizeBytes: 26214400, terminationProtection: true },
      ],
      charts: [{ name: 'italian-gaap', terminationProtection: true, properties: { version: '2026-12-19', jsonSchema: { type: 'object' }, complete: false } }],
      ledgers: [{ name: 'books', chart: 'italian-gaap', terminationProtection: true }, { name: 'budget', chart: 'italian-gaap', terminationProtection: false }],
      stores: [
        {
          name: 'leads',
          partitionKey: 'email',
          sortKey: 'receivedAt',
          indexes: [{ name: 'bySource', partitionKey: 'source', sortKey: '' }],
          terminationProtection: true,
          schema: leadSchema,
        },
      ],
      connectors: [],
      userPools: [
        {
          name: 'users',
          default: true,
          selfSignUp: true,
          groups: [{ name: 'admin', terminationProtection: true }],
          attributes: [{ name: 'plan', type: 'string', required: false }],
          passwordPolicy: {
            minimumLength: 8,
            requireUppercase: true,
            requireLowercase: true,
            requireNumbers: true,
            requireSymbols: false,
          },
          mfa: 'optional',
          terminationProtection: true,
          identityProviders: [
            { kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' },
          ],
          oauthCallbackPath: '/members/callback',
        },
      ],
      tasks: [
        {
          name: 'contact-form',
          kind: 'api',
          hash: 'sha256:contact-form',
          lambdaName: 'site-1-1a2b3c4d',
          permissions: [{ kind: 'ledger', name: 'books', capabilities: ['read', 'post'] }, { kind: 'store', name: 'leads', capabilities: ['read', 'write'] }],
          auth: PUBLIC_CLOUD_API_AUTH_RULE,
          environment: [
            { name: 'API_URL', kind: 'variable', required: false },
            { name: 'STRIPE_KEY', kind: 'secret', required: true },
          ],
          environmentDelivery: 'site',
          triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
          connectors: [],
          stepContract: null,
        },
        {
          name: 'greet-api',
          kind: 'api',
          hash: 'sha256:greet-api',
          lambdaName: 'site-1-5e6f7a8b',
          permissions: [],
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'groups-any', values: ['admin'] }],
          },
          environment: [],
          environmentDelivery: 'declared',
          triggers: [{ kind: 'http-api', routeName: 'greet-api' }],
          connectors: [],
          stepContract: null,
        },
      ],
    });
    expect('exportComplete' in manifest.stores[0]).toBe(false);
    expect('read' in manifest.stores[0]).toBe(false);
    expect('write' in manifest.stores[0]).toBe(false);
    expect(captured.puts.every((put) => put.Bucket === 'site-1-deploy')).toBe(true);
  });

  it('writes the hash of an agent step beside its name', async () => {
    const captured = capturingS3ClientFactory();
    const source = { source: 'step' as const, agent: 'support', profile: 'support-fast', model: 'openai/gpt', noteRecipient: { kind: 'root' as const }, step: { name: 'classify', conversation: { channel: 'whatsapp' as const, recipient: { kind: 'input' as const, field: 'ownerEmail' }, warmSeconds: 300 } } };
    const upload = (bundles: CloudTaskBundle[]) => new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles, credentials: CREDENTIALS, tasksWithSiteEnvironment: new Set(), stores: [], userPools: [], caseCategories: [],
      tasks: [{
        name: 'walde-step-classify', kind: 'agent', triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, environment: [],
        runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 }, agent: source, connectors: [{ connector: 'stripe', tool: 'refundPayment', limits: [] }],
      }],
    });
    const stepBundle = { ...bundle('walde-step-classify', 'site-1-classify'), agentDefinitionHash: 'sha256:support' };
    await upload([{ ...stepBundle, stepDefinitionHash: 'sha256:classify' }]);
    const manifest = manifestOf(captured.puts);
    expect(manifest.agents).toEqual([{ name: 'support', definitionHash: 'sha256:support' }]);
    expect(manifest.tasks[0].agent).toEqual({ ...source, step: { ...source.step, definitionHash: 'sha256:classify' } });
    expect(manifest.tasks[0].connectors).toEqual([{ connector: 'stripe', tool: 'refundPayment', limits: [] }]);
    await expect(upload([stepBundle])).rejects.toThrow('of an agent step has no definition hash');
  });

  it.each<[string, readonly AgentModelNeed[] | undefined, readonly UnreadCloudDirectory[]]>([
    [DEPLOY_MANIFEST_API_VERSION, undefined, []],
    [DEPLOY_MANIFEST_API_VERSION, [{ tool: 'read_sheet', needs: ['images'], required: true, step: null }], []],
    [MODEL_NEEDS_MANIFEST_API_VERSION, [{ tool: 'read_sheet', needs: ['images'], required: true, step: null }], ['templates']],
    ['2027-01-10', undefined, ['templates']],
  ])('writes the version %s for a push whose agents need %j and whose SDK left %j unread', async (apiVersion, modelNeeds, unreadDirectories) => {
    const captured = capturingS3ClientFactory();
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [{ ...bundle('walde-chat-support', 'site-1-support'), agentDefinitionHash: 'sha256:support' }],
      credentials: CREDENTIALS, tasksWithSiteEnvironment: new Set(), stores: [], userPools: [], caseCategories: [], unreadDirectories,
      tasks: [{
        name: 'walde-chat-support', kind: 'agent', triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, environment: [], connectors: [],
        runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 },
        agent: { source: 'chat', agent: 'support', profile: 'support', model: 'openai/gpt', chat: { name: 'support', description: 'Helps.', handle: 'support' }, ...(modelNeeds === undefined ? {} : { modelNeeds }) },
      }],
    });
    const manifest = manifestOf(captured.puts);
    expect(manifest.apiVersion).toBe(apiVersion);
    expect((manifest.tasks[0].agent as { modelNeeds?: unknown }).modelNeeds).toEqual(modelNeeds);
  });

  it('writes each agent once with its definition hash, and what its task runs', async () => {
    const captured = capturingS3ClientFactory();
    const agentTask = (profile: string) => ({
      name: `walde-chat-${profile}`, kind: 'agent' as const, triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, environment: [],
      runtime: { kind: 'job' as const, size: 'c1.medium' as const, timeoutSeconds: 3600, diskGb: 20 },
      agent: { source: 'chat' as const, agent: 'support', profile, model: 'openai/gpt', chat: { name: profile, description: 'Helps.', handle: profile } },
      connectors: [],
    });
    const agentBundle = (profile: string) => ({ ...bundle(`walde-chat-${profile}`, `site-1-${profile}`), agentDefinitionHash: 'sha256:support' });
    const upload = (bundles: CloudTaskBundle[]) => new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles, credentials: CREDENTIALS, tasksWithSiteEnvironment: new Set(), stores: [], userPools: [], caseCategories: ['support'], tasks: [agentTask('day'), agentTask('night')],
    });
    await upload([agentBundle('day'), agentBundle('night')]);
    const manifest = manifestOf(captured.puts);
    expect(manifest.agents).toEqual([{ name: 'support', definitionHash: 'sha256:support' }]);
    expect(manifest.caseCategories).toEqual(['support']);
    expect(manifest.tasks[0]).toMatchObject({ kind: 'agent', environmentDelivery: 'declared', triggers: [], agent: agentTask('day').agent });
    expect(manifest.runtimes[0]).toEqual({ kind: 'job', tasks: ['walde-chat-day'], size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 });
    await expect(upload([bundle('walde-chat-day', 'site-1-day')])).rejects.toThrow('has no definition hash');
  });

  it.each([[undefined], [{}], [{ speaker: 'masculine' as const }], [{ instructions: 'Slowly.' }]])('writes the voice %j of a profile in the same version of the manifest', async (voice) => {
    const captured = capturingS3ClientFactory();
    const agent = { source: 'chat' as const, agent: 'support', profile: 'day', model: 'openai/gpt', chat: { name: 'day', description: 'Helps.', handle: 'day' }, ...(voice === undefined ? {} : { voice }) };
    const upload = async (declared: typeof agent): Promise<ReturnType<typeof manifestOf>> => {
      captured.puts.length = 0;
      await new DeployBucketS3Uploader(captured.factory as never).upload({
        bundles: [{ ...bundle('walde-chat-day', 'site-1-day'), agentDefinitionHash: 'sha256:support' }], credentials: CREDENTIALS, tasksWithSiteEnvironment: new Set(), stores: [], userPools: [], caseCategories: [],
        tasks: [{
          name: 'walde-chat-day', kind: 'agent', triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, environment: [], connectors: [],
          runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 }, agent: declared,
        }],
      });
      return manifestOf(captured.puts);
    };
    const { voice: _voice, ...silent } = agent as typeof agent & { voice?: unknown };
    const [manifest, without] = [await upload(agent), await upload(silent as typeof agent)];
    expect(manifest.tasks[0].agent).toStrictEqual(agent);
    expect(without.tasks[0].agent).not.toHaveProperty('voice');
    expect(manifest.apiVersion).toBe(without.apiVersion);
  });

  it('writes each connector with its instructions and tools beside the case categories, and a tool as a task without triggers', async () => {
    const captured = capturingS3ClientFactory();
    const connector = {
      name: 'stripe', className: 'Stripe', filePath: '/project/stripe.ts', description: 'Refunds.', instructions: 'Look it up.\n', environment: [],
      tools: [{
        key: 'refundPayment', taskName: 'stripe-refund-payment', toolName: 'stripe__refundPayment', description: 'Refunds one.',
        inputJsonSchema: { type: 'object' }, outputJsonSchema: { type: 'object', properties: {} }, oncePerStep: false, readOnly: false,
        definitionHash: 'hash', runtime: DEFAULT_RUNTIME,
      }],
    };
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('stripe-refund-payment', 'site-1-5e6f7a8b')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      stores: [],
      userPools: [],
      connectors: [connector],
      caseCategories: ['refunds'],
      tasks: [{ name: 'stripe-refund-payment', kind: 'connector-tool', triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, runtime: DEFAULT_RUNTIME }],
    });
    const manifest = manifestOf(captured.puts);
    expect(manifest.connectors).toEqual([{
      name: 'stripe', description: 'Refunds.', instructions: 'Look it up.\n',
      tools: [{
        key: 'refundPayment', task: 'stripe-refund-payment', description: 'Refunds one.',
        inputSchema: { type: 'object' }, outputSchema: { type: 'object', properties: {} }, oncePerStep: false, readOnly: false, definitionHash: 'hash',
      }],
    }]);
    expect(manifest.caseCategories).toEqual(['refunds']);
    expect(manifest.tasks[0]).toMatchObject({ kind: 'connector-tool', triggers: [], connectors: [], environmentDelivery: 'declared', stepContract: null });
  });

  it('writes the compiled workflows as they are, sorted by name, and a task of theirs without a trigger', async () => {
    const captured = capturingS3ClientFactory();
    const workflowNamed = (name: string): CompiledWorkflow => ({
      apiVersion: '2026-12-26',
      name,
      upgradePolicy: 'PINNED',
      defaultCategory: null,
      stateSchema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
      startStep: 'classify',
      steps: [{
        key: 'classify',
        kind: 'task',
        task: { name: 'classify' },
        reads: [{ field: 'message', required: true, source: 'state' }],
        writes: [],
        forEach: null,
        routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'end' } }],
      }],
    });

    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('classify', 'site-1-5e6f7a8b')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: [{ name: 'classify', kind: 'task', triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, runtime: DEFAULT_RUNTIME }],
      workflows: [workflowNamed('triage'), workflowNamed('handle-request')],
    });

    const manifest = manifestOf(captured.puts);
    expect(manifest.workflows).toEqual([workflowNamed('handle-request'), workflowNamed('triage')]);
    expect(manifest.tasks[0].triggers).toEqual([]);
  });

  it('writes empty case categories, agents, workflows, feeds, files, ledgers, charts, stores and userPools lists when the project declares none', async () => {
    const captured = capturingS3ClientFactory();
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('greet-api', 'site-1-5e6f7a8b')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: [{ name: 'greet-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'greet-api' }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, runtime: DEFAULT_RUNTIME }],
    });
    const manifest = manifestOf(captured.puts);
    expect(manifest.apiVersion).toBe('2027-01-12');
    expect(manifest.agents).toEqual([]);
    expect(manifest.workflows).toEqual([]);
    expect(manifest.caseCategories).toEqual([]);
    expect(manifest.whatsappTemplates).toEqual([]);
    expect(manifest.files).toEqual([]);
    expect(manifest.feeds).toEqual([]);
    expect(manifest.charts).toEqual([]);
    expect(manifest.ledgers).toEqual([]);
    expect(manifest.stores).toEqual([]);
    expect(manifest.connectors).toEqual([]);
    expect(manifest.userPools).toEqual([]);
    expect(manifest.tasks).toEqual([
      {
        name: 'greet-api',
        kind: 'api',
        hash: 'sha256:greet-api',
        lambdaName: 'site-1-5e6f7a8b',
        permissions: [],
        auth: PUBLIC_CLOUD_API_AUTH_RULE,
        environment: [],
        environmentDelivery: 'declared',
        triggers: [{ kind: 'http-api', routeName: 'greet-api' }],
        connectors: [],
        stepContract: null,
      },
    ]);
  });

  it('writes the step contract that the SDK of the project reports, one this SDK does not know included', async () => {
    const captured = capturingS3ClientFactory();
    const reporting = (name: string, stepContract: string | null | undefined): CloudTaskDescriptor => ({
      ...apiDescriptor(name), ...(stepContract === undefined ? {} : { stepContract }),
    });
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('with-output', 'site-1-1'), bundle('without', 'site-1-2'), bundle('from-an-older-sdk', 'site-1-3'), bundle('from-a-newer-sdk', 'site-1-4')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      stores: [],
      userPools: [],
      tasks: [
        reporting('with-output', '2026-12-23'), reporting('without', null), reporting('from-an-older-sdk', undefined), reporting('from-a-newer-sdk', '2027-06-01'),
      ],
      caseCategories: [],
    });
    expect(manifestOf(captured.puts).tasks.map(({ name, stepContract }) => [name, stepContract])).toEqual([
      ['with-output', '2026-12-23'], ['without', null], ['from-an-older-sdk', null], ['from-a-newer-sdk', '2027-06-01'],
    ]);
  });

  it('refuses a bundle with no descriptor entry instead of inventing an empty one', async () => {
    const captured = capturingS3ClientFactory();
    const attempt = new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('orphan-api', 'site-1-00000000')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(attempt).rejects.toThrow(/orphan-api/);
    expect(captured.puts).toEqual([]);
  });

  it('gzips every bundle when the credentials list gzip, keeping the key and the manifest hash of the raw bundle', async () => {
    const captured = capturingS3ClientFactory();
    const bundles = [largeBundle('contact-form'), largeBundle('greet-api')];
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles,
      credentials: GZIP_CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: [apiDescriptor('contact-form'), apiDescriptor('greet-api')],
    });

    // The bundles are compressed and sent side by side, in no fixed order.
    const bundlePuts = captured.puts.filter((put) => put.Key !== 'deploy-manifest.json').sort((left, right) => (left.Key! < right.Key! ? -1 : 1));
    expect(bundlePuts.map((put) => put.Key)).toEqual(['lambdas/contact-form/bundle.js', 'lambdas/greet-api/bundle.js']);
    for (const [index, put] of bundlePuts.entries()) {
      const body = Buffer.from(put.Body as Uint8Array);
      expect([body[0], body[1]]).toEqual([0x1f, 0x8b]);
      expect(body.length).toBeLessThan(bundles[index].bundle.size);
      expect(gunzipSync(body).equals(Buffer.from(await bundles[index].bundle.read()))).toBe(true);
      expect(put.ContentType).toBe('application/gzip');
    }
    const manifest = manifestOf(captured.puts);
    expect(manifest.tasks.map((task) => task.hash)).toEqual(['sha256:contact-form', 'sha256:greet-api']);
    expect(captured.puts[captured.puts.length - 1].Key).toBe('deploy-manifest.json');
  });

  it('writes the raw bytes as application/javascript when the credentials list raw alone', async () => {
    const captured = capturingS3ClientFactory();
    const bundles = [largeBundle('contact-form')];
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles,
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: [apiDescriptor('contact-form')],
    });
    expect(captured.puts[0].Key).toBe('lambdas/contact-form/bundle.js');
    expect(captured.puts[0].Body).toBe(await bundles[0].bundle.read());
    expect(captured.puts[0].ContentType).toBe('application/javascript');
  });

  it('writes the manifest only after every bundle PUT resolved, with at most UPLOAD_CONCURRENCY bundles in flight', async () => {
    expect(UPLOAD_CONCURRENCY).toBe(4);
    const delayed = delayedS3ClientFactory();
    const names = Array.from({ length: 10 }, (_unused, index) => `task-${index}`);
    await new DeployBucketS3Uploader(delayed.factory as never).upload({
      bundles: names.map((name) => largeBundle(name)),
      // Raw, so each PUT starts as soon as its slot does and the start order
      // is the order the uploader takes the bundles in.
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: names.map((name) => apiDescriptor(name)),
    });

    expect(delayed.maxInFlight()).toBeLessThanOrEqual(UPLOAD_CONCURRENCY);
    expect(delayed.maxInFlight()).toBeGreaterThan(1);
    const manifestStart = delayed.events.indexOf('start:deploy-manifest.json');
    expect(manifestStart).toBe(delayed.events.length - 2);
    for (const name of names) {
      expect(delayed.events.indexOf(`resolved:lambdas/${name}/bundle.js`)).toBeLessThan(manifestStart);
    }
    // Started in the order of the input.
    const starts = delayed.events.filter((event) => event.startsWith('start:lambdas/'));
    expect(starts).toEqual(names.map((name) => `start:lambdas/${name}/bundle.js`));
  });
});

/** A plain task's triggers reach the manifest as the descriptor carries them (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('DeployBucketS3Uploader: the triggers of a plain task', () => {
  it('writes a schedule trigger with its id, its schedule and its static input, and an event trigger with its id and name, verbatim', async () => {
    const captured = capturingS3ClientFactory();
    const schedule = { type: 'weekly', on: ['monday', 'friday'], at: '09:00', timeZone: 'Europe/Rome' };
    const input = { region: 'eu', maxBatch: '100' };

    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('sync-crm', 'site-1-3e4f5a6b')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: [{
        name: 'sync-crm',
        kind: 'task',
        triggers: [
          { kind: 'schedule', id: 'poll', schedule, input },
          { kind: 'event', id: 'on-lead', name: 'lead.created' },
        ],
        permissions: [],
        auth: PUBLIC_CLOUD_API_AUTH_RULE,
        runtime: DEFAULT_RUNTIME,
      }],
    });

    const manifest = manifestOf(captured.puts);
    expect(manifest.apiVersion).toBe('2027-01-12');
    expect(manifest.tasks).toEqual([{
      name: 'sync-crm',
      kind: 'task',
      hash: 'sha256:sync-crm',
      lambdaName: 'site-1-3e4f5a6b',
      permissions: [],
      auth: PUBLIC_CLOUD_API_AUTH_RULE,
      environment: [],
      environmentDelivery: 'declared',
      triggers: [
        { kind: 'schedule', id: 'poll', schedule, input },
        { kind: 'event', id: 'on-lead', name: 'lead.created' },
      ],
      connectors: [],
      stepContract: null,
    }]);
    expect(captured.puts.map((put) => put.Key)).toEqual(['lambdas/sync-crm/bundle.js', 'deploy-manifest.json']);
  });

  it('writes the bundle of a shared Lambda once under its own prefix, with one runtimes entry and the declared environment alone', async () => {
    const captured = capturingS3ClientFactory();
    const runtime = { kind: 'grouped' as const, name: 'orders', memoryMb: 1024, timeoutSeconds: 30 };
    const shared = (name: string): CloudTaskBundle => ({ ...bundle(name, 'site-1-5f1c9a2e'), hash: 'sha256:orders', sharedLambda: true });
    const lambda = {
      kind: 'grouped' as const, name: 'orders', accessSetHash: 'a'.repeat(64), lambdaName: 'site-1-5f1c9a2e',
      accessSet: { permissions: [], secrets: [], connectors: [] }, tasks: ['get-order', 'list-orders'], memoryMb: 1024, timeoutSeconds: 30,
    };

    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [shared('get-order'), bundle('health', 'site-1-1a2b3c4d'), shared('list-orders')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      caseCategories: [],
      sharedLambdas: [lambda],
      stores: [],
      userPools: [],
      tasks: [{ ...apiDescriptor('get-order'), runtime }, apiDescriptor('health'), { ...apiDescriptor('list-orders'), runtime }],
    });

    expect(captured.puts.map((put) => put.Key).sort()).toEqual([
      'deploy-manifest.json', 'lambdas/health/bundle.js', 'shared-lambdas/site-1-5f1c9a2e/bundle.js',
    ]);
    const manifest = manifestOf(captured.puts);
    expect(manifest.runtimes).toEqual([
      { kind: 'grouped', name: 'orders', accessSetHash: 'a'.repeat(64), tasks: ['get-order', 'list-orders'], memoryMb: 1024, timeoutSeconds: 30 },
      { kind: 'dedicated', tasks: ['health'], memoryMb: 512, timeoutSeconds: 30 },
    ]);
    expect(manifest.tasks.map((task) => [task.name, task.lambdaName, task.hash, task.environmentDelivery])).toEqual([
      ['get-order', 'site-1-5f1c9a2e', 'sha256:orders', 'declared'],
      ['health', 'site-1-1a2b3c4d', 'sha256:health', 'declared'],
      ['list-orders', 'site-1-5f1c9a2e', 'sha256:orders', 'declared'],
    ]);
  });

  it('writes a job as a runtime of its own kind, with a task that has no trigger', async () => {
    const captured = capturingS3ClientFactory();
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('export-orders')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      stores: [],
      userPools: [],
      caseCategories: [],
      tasks: [{ ...apiDescriptor('export-orders'), kind: 'task', triggers: [], runtime: { kind: 'job', size: 'm1.large', timeoutSeconds: 7_200, diskGb: 50 } }],
    });
    const manifest = manifestOf(captured.puts);
    expect(manifest.runtimes).toEqual([{ kind: 'job', tasks: ['export-orders'], size: 'm1.large', timeoutSeconds: 7_200, diskGb: 50 }]);
    expect(manifest.tasks).toMatchObject([{ name: 'export-orders', kind: 'task', triggers: [] }]);
  });

  it('writes one runtime for each group of a container pool, whose tasks keep their own bundles', async () => {
    const captured = capturingS3ClientFactory();
    const settings = { size: 'm1.medium' as const, timeoutSeconds: 3_600, diskGb: 20, runsPerContainer: 20, maxContainers: 5, minWarm: 0, idleTimeoutSeconds: 600 };
    const runtime = { kind: 'container-pool' as const, name: 'shared', ...settings };
    const group = (accessSetHash: string, tasks: string[]) => ({ pool: 'shared', ...settings, accessSetHash, accessSet: { permissions: [], secrets: [], connectors: [] }, tasks });
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('draft-reply'), bundle('sort-message'), bundle('sync-crm')],
      credentials: CREDENTIALS,
      tasksWithSiteEnvironment: new Set(),
      containerPools: [group('a'.repeat(64), ['draft-reply', 'sort-message']), group('b'.repeat(64), ['sync-crm'])],
      caseCategories: [],
      stores: [],
      userPools: [],
      tasks: ['draft-reply', 'sort-message', 'sync-crm'].map((name) => ({ ...apiDescriptor(name), kind: 'task' as const, triggers: [], runtime })),
    });
    const manifest = manifestOf(captured.puts);
    expect(manifest.runtimes).toEqual([
      { kind: 'container-pool', name: 'shared', accessSetHash: 'a'.repeat(64), tasks: ['draft-reply', 'sort-message'], ...settings },
      { kind: 'container-pool', name: 'shared', accessSetHash: 'b'.repeat(64), tasks: ['sync-crm'], ...settings },
    ]);
    expect(captured.puts.map((put) => put.Key)).toEqual(expect.arrayContaining(['lambdas/draft-reply/bundle.js', 'lambdas/sort-message/bundle.js', 'lambdas/sync-crm/bundle.js']));
  });
});
