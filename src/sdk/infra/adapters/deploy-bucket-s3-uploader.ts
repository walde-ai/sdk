import { promisify } from 'util';
import { gzip } from 'zlib';

import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { PutObjectCommandInput, PutObjectCommandOutput } from '@aws-sdk/client-s3';

import { UiUploadCredentials } from '@/sdk/domain/entities';
import { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import { deployManifestApiVersionFor } from '@/sdk/domain/entities/deploy-manifest-api-version';
import { IDeployBucketUploader, UploadDeployArtifactsInput, UploadDeployArtifactsResult } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { debugLog } from '@/std';
import { WaldeSystemError } from '@/sdk/domain/errors';
import { putFirstDeployObject } from '@/sdk/infra/adapters/put-first-deploy-object';
import type { DeployManifest, DeployManifestAgent, DeployManifestAgentSource, DeployManifestRuntime, DeployManifestStore, DeployManifestTask } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudAgentTaskSource } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * How many bundles are compressed and uploaded at once. It bounds the
 * uploader's sockets and the memory the gzip copies take.
 */
export const UPLOAD_CONCURRENCY = 4;

/** The gzip level of a compressed bundle: 7.5 MB to about 1.2 MB in under 100 ms. */
export const BUNDLE_GZIP_LEVEL = 6;

const gzipAsync = promisify(gzip);

/**
 * Runs `work` over `items` with at most `limit` in flight, starting them in
 * the order of `items`. The first failure rejects the whole run; the items
 * not started yet are not started.
 */
async function forEachBounded<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const item = items[next];
      next += 1;
      try {
        await work(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

/** What a task of an agent runs, with the hash its bundle gives a step. */
function agentSourceOf(source: CloudAgentTaskSource, bundle: CloudTaskBundle): DeployManifestAgentSource {
  if (source.source === 'chat') {
    return source;
  }
  if (bundle.stepDefinitionHash === undefined) {
    throw new WaldeSystemError(`The bundle "${bundle.name}" of an agent step has no definition hash`, undefined, { bundleName: bundle.name });
  }
  return { ...source, step: { ...source.step, definitionHash: bundle.stepDefinitionHash } };
}

export class DeployBucketS3Uploader implements IDeployBucketUploader {
  constructor(
    private readonly s3ClientFactory?: S3ClientFactory
  ) {}

  async upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult> {
    // The manifest is assembled before anything reaches the bucket, so a
    // push that cannot be described uploads nothing. The manifest carries the
    // WhatsApp templates, the case categories, the agents whose tasks it holds, the connectors with their tools and instructions, the compiled workflows, the feeds, the file stores with their settings, the ledgers, the charts of accounts and each store's settings (its sort key and
    // indexes included, the empty string standing for no sort key) and exported
    // schema (dropping the descriptor-only `exportComplete` flag), the user
    // pools with their identity providers and OAuth callback path, and, per task, its kind, its triggers of every kind, its merged `permissions`,
    // its `auth` rule, its environment entries, their delivery and its step contract, and the
    // runtimes the tasks run in. The descriptor holds one
    // entry per pushed file, so a bundle without one is a broken push rather
    // than a task without declarations.
    const manifest: DeployManifest = {
      apiVersion: deployManifestApiVersionFor({
        unread: input.unreadDirectories ?? [],
        hasModelNeeds: input.tasks.some((task) => task.kind === 'agent' && task.agent.modelNeeds !== undefined),
      }),
      stores: input.stores.map((store): DeployManifestStore => ({
        name: store.name,
        partitionKey: store.partitionKey,
        sortKey: store.sortKey,
        indexes: store.indexes.map((index) => ({ name: index.name, partitionKey: index.partitionKey, sortKey: index.sortKey })),
        terminationProtection: store.terminationProtection,
        schema: store.schema,
      })),
      charts: (input.charts ?? []).map((chart) => ({
        name: chart.name,
        terminationProtection: chart.terminationProtection,
        properties: {
          version: chart.properties.version,
          jsonSchema: chart.properties.jsonSchema,
          complete: chart.properties.complete,
        },
      })),
      ledgers: [...(input.ledgers ?? [])]
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
        .map((ledger) => ({ name: ledger.name, chart: ledger.chart, terminationProtection: ledger.terminationProtection })),
      files: [...(input.files ?? [])]
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
        .map((store) => ({
          name: store.name,
          access: store.access,
          accept: [...store.accept],
          maxSizeBytes: store.maxSizeBytes,
          terminationProtection: store.terminationProtection,
        })),
      connectors: (input.connectors ?? []).map((connector) => ({
        name: connector.name,
        description: connector.description,
        instructions: connector.instructions,
        tools: connector.tools.map((tool) => ({
          key: tool.key,
          task: tool.taskName,
          description: tool.description,
          inputSchema: tool.inputJsonSchema,
          outputSchema: tool.outputJsonSchema,
          oncePerStep: tool.oncePerStep,
          readOnly: tool.readOnly,
          definitionHash: tool.definitionHash,
        })),
      })),
      feeds: [...(input.feeds ?? [])]
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
        .map((feed) => ({ name: feed.name, auth: feed.auth, parameters: feed.parameters, check: feed.check })),
      userPools: input.userPools.map((pool) => ({
        name: pool.name,
        default: pool.default,
        selfSignUp: pool.selfSignUp,
        groups: pool.groups.map((group) => ({
          name: group.name,
          terminationProtection: group.terminationProtection,
        })),
        attributes: pool.attributes.map((attribute) => ({
          name: attribute.name,
          type: attribute.type,
          required: attribute.required,
        })),
        passwordPolicy: { ...pool.passwordPolicy },
        mfa: pool.mfa,
        terminationProtection: pool.terminationProtection,
        identityProviders: pool.identityProviders.map((provider) => ({
          kind: provider.kind,
          clientIdVariable: provider.clientIdVariable,
          clientSecretSecret: provider.clientSecretSecret,
        })),
        oauthCallbackPath: pool.oauthCallbackPath,
      })),
      workflows: [...(input.workflows ?? [])]
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)),
      caseCategories: input.caseCategories,
      whatsappTemplates: (input.whatsappTemplates ?? []).map(({ name, category, variables, bodies }) => ({
        name,
        category,
        variables: variables.map((variable) => ({ name: variable.name, example: variable.example })),
        bodies: bodies.map((text) => ({ language: text.language, body: text.body })),
      })),
      tasks: input.bundles.map((bundle): DeployManifestTask => {
        const descriptor = this.descriptorOf(bundle, input.tasks);
        return {
          name: bundle.name,
          kind: descriptor.kind,
          hash: bundle.hash,
          lambdaName: bundle.lambdaName,
          permissions: descriptor.permissions,
          auth: descriptor.auth,
          environment: [...(descriptor.environment ?? [])].sort((left, right) =>
            left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
          ),
          environmentDelivery: input.tasksWithSiteEnvironment.has(bundle.name) ? 'site' : 'declared',
          triggers: descriptor.triggers.map((trigger) => ({ ...trigger })),
          connectors: descriptor.kind === 'agent' ? descriptor.connectors : [],
          ...(descriptor.kind === 'agent' ? { agent: agentSourceOf(descriptor.agent, bundle) } : {}),
          // A project whose SDK predates steps reports nothing: the runtime in its bundles knows no step.
          stepContract: descriptor.stepContract ?? null,
        };
      }),
      agents: this.agentsOf(input),
      runtimes: [
        ...input.bundles
          .filter((bundle) => !bundle.sharedLambda)
          .flatMap((bundle): DeployManifestRuntime[] => {
            const { runtime } = this.descriptorOf(bundle, input.tasks);
            switch (runtime.kind) {
              case 'job':
                return [{ kind: 'job', tasks: [bundle.name], size: runtime.size, timeoutSeconds: runtime.timeoutSeconds, diskGb: runtime.diskGb }];
              case 'container-pool':
                return []; // Its entry is that of its group, below.
              default:
                return [{ kind: 'dedicated', tasks: [bundle.name], memoryMb: runtime.memoryMb, timeoutSeconds: runtime.timeoutSeconds }];
            }
          }),
        ...(input.containerPools ?? []).map((group): DeployManifestRuntime => ({
          kind: 'container-pool',
          name: group.pool,
          accessSetHash: group.accessSetHash,
          tasks: group.tasks,
          size: group.size,
          timeoutSeconds: group.timeoutSeconds,
          diskGb: group.diskGb,
          runsPerContainer: group.runsPerContainer,
          maxContainers: group.maxContainers,
          minWarm: group.minWarm,
          idleTimeoutSeconds: group.idleTimeoutSeconds,
        })),
        ...(input.sharedLambdas ?? []).map((lambda): DeployManifestRuntime => ({
          kind: lambda.kind,
          name: lambda.name,
          accessSetHash: lambda.accessSetHash,
          tasks: lambda.tasks,
          memoryMb: lambda.memoryMb,
          timeoutSeconds: lambda.timeoutSeconds,
        })),
      ]
        .sort((left, right) => (left.tasks[0] < right.tasks[0] ? -1 : left.tasks[0] > right.tasks[0] ? 1 : 0)),
    };

    const client = this.createS3Client(input.credentials);

    // The bucket keeps the manifest of the last push, and a deploy applies the
    // manifest it finds there. Writing each object of a first deploy only
    // where nobody pushed one therefore orders it before every other push: one
    // that came earlier refuses it, and one that comes later overwrites it.
    const { firstDeploy } = input;
    const put = async (object: PutObjectCommandInput): Promise<PutObjectCommandOutput> => (firstDeploy === undefined
      ? await client.send(new PutObjectCommand(object))
      : await putFirstDeployObject({ client, object, isStarter: firstDeploy.isStarter }));

    const compress = input.credentials.bundleEncodings.includes('gzip');
    // The tasks of a shared Lambda have one bundle, uploaded once under the
    // Lambda's name; its prefix can never meet a task's `lambdas/<task>/`.
    const objects = new Map(input.bundles.map((bundle): [string, CloudTaskBundle] => [
      bundle.sharedLambda ? `shared-lambdas/${bundle.lambdaName}/bundle.js` : `lambdas/${bundle.name}/bundle.js`,
      bundle,
    ]));
    await forEachBounded([...objects], UPLOAD_CONCURRENCY, async ([key, bundle]): Promise<void> => {
      // The bundle is a single self-contained JavaScript file produced by
      // esbuild (see BundleBuilder), the source artifact for a user task
      // Lambda. It is NOT a ZIP: the SDK only produces the source artifact, the
      // same way `packages/api/build-lambdas.js` produces
      // `dist/lambdas/<name>/index.js` for control-plane Lambdas. The
      // control-plane task Lambda manager is responsible
      // for packaging it into the Lambda `ZipFile` shape at deploy time, exactly
      // as CDK's `lambda.Code.fromAsset` packages the directory asset for
      // control-plane Lambdas. Keeping the artifact as raw JS keeps the SDK
      // decoupled from the Lambda runtime packaging contract. When the
      // platform's deploy inflates gzip, which its upload credentials say,
      // the bytes travel gzip and the deploy inflates them by their magic
      // bytes; the manifest's hash stays over the raw bundle either way.
      const code = await bundle.bundle.read();
      const body = compress
        ? await gzipAsync(code, { level: BUNDLE_GZIP_LEVEL })
        : code;
      await put({
        Bucket: input.credentials.bucketName,
        Key: key,
        Body: body,
        ContentType: compress ? 'application/gzip' : 'application/javascript',
      });
      debugLog('Deploy bundle uploaded', {
        bucketName: input.credentials.bucketName,
        key,
        encoding: compress ? 'gzip' : 'raw',
        bundleBytes: bundle.bundle.size,
        uploadedBytes: body.length,
      });
    });

    // The manifest is the last write, after every bundle's PUT answered.
    const manifestUpload = await put({
      Bucket: input.credentials.bucketName,
      Key: 'deploy-manifest.json',
      Body: JSON.stringify(manifest, null, 2),
      ContentType: 'application/json',
    });

    debugLog('Deploy manifest uploaded', {
      bucketName: input.credentials.bucketName,
      bundleCount: objects.size,
      functionCount: manifest.tasks.length,
      taskCount: manifest.tasks.length,
      storeCount: manifest.stores.length,
      storeNames: manifest.stores.map(store => store.name),
      chartNames: manifest.charts.map(chart => chart.name),
      ledgerNames: manifest.ledgers.map(ledger => ledger.name),
      connectorNames: manifest.connectors.map(connector => connector.name),
      fileStoreNames: manifest.files.map(store => store.name),
      agentNames: manifest.agents.map(agent => agent.name),
      feedNames: manifest.feeds.map(feed => feed.name),
      workflowNames: manifest.workflows.map(workflow => workflow.name),
      caseCategoryCount: manifest.caseCategories.length,
      whatsappTemplateNames: manifest.whatsappTemplates.map(template => template.name),
      functionNames: manifest.tasks.map(task => task.name),
      manifestEtag: manifestUpload.ETag ?? '',
    });

    if (!manifestUpload.ETag) {
      throw new WaldeSystemError('Missing ETag after deploy manifest upload', undefined, {
        bucketName: input.credentials.bucketName,
      });
    }

    return { manifestEtag: manifestUpload.ETag };
  }

  /** The agents of the pushed tasks, each once: two profiles of one agent have one definition. */
  private agentsOf(input: UploadDeployArtifactsInput): DeployManifestAgent[] {
    const hashes = new Map<string, string>();
    for (const bundle of input.bundles) {
      const descriptor = this.descriptorOf(bundle, input.tasks);
      if (descriptor.kind !== 'agent') {
        continue;
      }
      if (bundle.agentDefinitionHash === undefined) {
        throw new WaldeSystemError(`The bundle "${bundle.name}" of an agent has no definition hash`, undefined, { bundleName: bundle.name });
      }
      hashes.set(descriptor.agent.agent, bundle.agentDefinitionHash);
    }
    return [...hashes]
      .map(([name, definitionHash]) => ({ name, definitionHash }))
      .sort((left, right) => (left.name < right.name ? -1 : 1));
  }

  private descriptorOf(bundle: CloudTaskBundle, tasks: UploadDeployArtifactsInput['tasks']): UploadDeployArtifactsInput['tasks'][number] {
    const descriptor = tasks.find((task) => task.name === bundle.name);
    if (!descriptor) {
      throw new WaldeSystemError(`No descriptor entry matches the pushed bundle "${bundle.name}"`, undefined, {
        bundleName: bundle.name,
      });
    }
    return descriptor;
  }

  private createS3Client(credentials: DeployBucketCredentials): S3Client {
    if (this.s3ClientFactory) {
      const uiUploadCredentials = new UiUploadCredentials(
        credentials.accessKeyId,
        credentials.secretAccessKey,
        credentials.sessionToken,
        new Date(Date.now() + 15 * 60 * 1000),
        credentials.region,
        credentials.bucketName
      );
      return this.s3ClientFactory.createS3Client(uiUploadCredentials) as S3Client;
    }

    return new S3Client({
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
      },
    });
  }
}
