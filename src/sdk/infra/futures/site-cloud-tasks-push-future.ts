import { realpathSync } from 'fs';
import os from 'os';
import path from 'path';

import { Future, Result } from '@/std';

import type { CloudDeployResult } from '@/sdk/domain/entities/cloud-deploy-result';
import type { UnconfiguredRequiredEntry } from '@/sdk/domain/entities/site-environment';
import type { CloudTaskSourceFile } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { FirstDeployCloudCode } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { UndeclaredEnvironmentRead } from '@/sdk/domain/entities/undeclared-environment-read';
import { WaldeError } from '@/sdk/domain/errors';
import { FindUndeclaredEnvironmentReads } from '@/sdk/domain/interactors/cloud/find-undeclared-environment-reads';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import { PushCloudTasks, PushCloudTasksInput } from '@/sdk/domain/interactors/cloud/push-cloud-tasks';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import { CheckAgentBundles } from '@/sdk/domain/interactors/cloud/check-agent-bundles';
import { AGENT_BUNDLE_LOAD_TIMEOUT_MS, ChildProcessAgentBundleLoader } from '@/sdk/infra/adapters/child-process-agent-bundle-loader';
import { BundleBuilder, MAX_BUNDLE_ENTRY_POINTS_PER_BUILD } from '@/sdk/infra/adapters/bundle-builder';
import {
  listChartFiles,
  listLedgerFiles,
  listFeedFiles,
  listFileStoreFiles,
  feedsDirectoryBeside,
  filesDirectoryBeside,
  listToolFiles,
  toolsDirectoryBeside,
  listSkillFiles,
  listSkillFolders,
  skillsDirectoryBeside,
  casesDirectoryBeside,
  listCaseCategoriesFiles,
  listWhatsAppTemplateFiles,
  templatesDirectoryBeside,
  listConnectorFiles,
  connectorsDirectoryBeside,
  listAgentFiles,
  listStepFiles,
  agentsDirectoryBeside,
  stepsDirectoryBeside,
  listWorkflowFiles,
  listWorkflowVersionsFiles,
  workflowsDirectoryBeside,
  listPresetFiles,
  listStoreFiles,
  listUserPoolFiles,
  presetsDirectoryBeside,
} from '@/sdk/infra/adapters/cloud-source-files';
import { CLOUD_DESCRIPTOR_TIMEOUT_MS, EsbuildCloudDescriptorRunner } from '@/sdk/infra/adapters/esbuild-cloud-descriptor-runner';
import { findWorkspaceRootDirectory } from '@/sdk/infra/adapters/cloud-package-directory';
import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { DeployBucketS3Uploader } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import { WriterApiCloudApiDeployTriggerRepo } from '@/sdk/infra/adapters/repositories/writer-api-cloud-api-deploy-trigger-repo';
import { WriterApiCloudApiDeployStatusRepo } from '@/sdk/infra/adapters/repositories/writer-api-cloud-api-deploy-status-repo';
import { AwaitCloudDeployOutcome } from '@/sdk/domain/interactors/cloud/await-cloud-deploy-outcome';
import { WriterApiCloudApiUploadCredentialsRepo } from '@/sdk/infra/adapters/repositories/writer-api-cloud-api-upload-credentials-repo';
import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { debugLog } from '@/std';

/** What a caller of `push()` may pass. */
export interface SiteCloudTasksPushOptions {
  /** Hears, before the deploy is triggered, the required entries this push declares that the site does not declare yet. */
  onNewRequiredEntries?: (entries: readonly UnconfiguredRequiredEntry[]) => void;
  /**
   * Hears, once and before the deploy is triggered, the reads of
   * configuration by a task that does not declare it; not called when there
   * are none. The files are named from the project's root.
   */
  onUndeclaredReads?: (reads: readonly UndeclaredEnvironmentRead[]) => void;
  /**
   * Set only by a project's first deploy: the push errs with a
   * `WaldeNewerContentKeptError`, and deploys nothing, when cloud code was
   * already pushed to the site.
   */
  firstDeploy?: FirstDeployCloudCode;
}

export interface SiteCloudTasksPushFutureParams extends SiteCloudTasksPushOptions {
  parent: WaldeAdmin;
  siteId: string;
  /** The task files to push, each with the kind it is read as; empty when none were enumerated yet. */
  taskFiles: readonly CloudTaskSourceFile[];
  /** Resolves the task files when the push runs, for a chain that enumerates them lazily. */
  taskFilesProvider?: () => Promise<readonly CloudTaskSourceFile[]>;
  storesDirectoryPath: string;
  userPoolsDirectoryPath: string;
  /**
   * The presets directory, existing or not; `presets` beside the user pools
   * directory when omitted.
   */
  presetsDirectoryPath?: string;
}

/**
 * The terminal future of a cloud code push: it reads the project's task and
 * store and user pool declarations once, builds one bundle per task, uploads them with the
 * deploy manifest, triggers the asynchronous deploy, and waits for its
 * outcome: it answers once the deploy completed, and errs with a
 * `WaldeCloudDeployError` when the platform refused or failed it.
 */
export class SiteCloudTasksPushFuture extends Future<CloudDeployResult, WaldeAdmin> {
  private readonly siteId: string;
  private readonly taskFiles: readonly CloudTaskSourceFile[];
  private readonly taskFilesProvider?: () => Promise<readonly CloudTaskSourceFile[]>;
  private readonly storesDirectoryPath: string;
  private readonly userPoolsDirectoryPath: string;
  private readonly presetsDirectoryPath: string;
  private readonly onNewRequiredEntries?: (entries: readonly UnconfiguredRequiredEntry[]) => void;
  private readonly onUndeclaredReads?: (reads: readonly UndeclaredEnvironmentRead[]) => void;
  private readonly firstDeploy?: FirstDeployCloudCode;

  constructor(params: SiteCloudTasksPushFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
    this.taskFiles = params.taskFiles;
    this.taskFilesProvider = params.taskFilesProvider;
    this.storesDirectoryPath = params.storesDirectoryPath;
    this.userPoolsDirectoryPath = params.userPoolsDirectoryPath;
    this.presetsDirectoryPath = params.presetsDirectoryPath ?? presetsDirectoryBeside(params.userPoolsDirectoryPath);
    this.onNewRequiredEntries = params.onNewRequiredEntries;
    this.onUndeclaredReads = params.onUndeclaredReads;
    this.firstDeploy = params.firstDeploy;
  }

  async resolve(): Promise<Result<CloudDeployResult, WaldeError>> {
    const taskFiles = this.taskFilesProvider ? await this.taskFilesProvider() : this.taskFiles;
    const storeFilePaths = await this.resolveStoreFilePaths();
    const userPoolFilePaths = await this.resolveUserPoolFilePaths();
    // Charts live beside the stores: dev/cloud/src/charts.
    const chartFilePaths = await listChartFiles(path.join(path.dirname(this.storesDirectoryPath), 'charts'));
    // Ledgers live beside the stores too: dev/cloud/src/ledgers.
    const ledgerFilePaths = await listLedgerFiles(path.join(path.dirname(this.storesDirectoryPath), 'ledgers'));
    // File stores live beside the stores too: dev/cloud/src/files.
    const fileFilePaths = await listFileStoreFiles(filesDirectoryBeside(this.storesDirectoryPath));
    // Tools live beside the stores too: dev/cloud/src/tools.
    const toolFilePaths = await listToolFiles(toolsDirectoryBeside(this.storesDirectoryPath));
    // Skills live beside the stores too: dev/cloud/src/skills, each with its folder.
    const skillsDirectoryPath = skillsDirectoryBeside(this.storesDirectoryPath);
    const skillFilePaths = await listSkillFiles(skillsDirectoryPath);
    const skillFolders = await listSkillFolders(skillsDirectoryPath);
    // Connectors live beside the stores too: dev/cloud/src/connectors, each with its folder.
    const connectorFilePaths = await listConnectorFiles(connectorsDirectoryBeside(this.storesDirectoryPath));
    // Agents and their profiles live beside the stores too: dev/cloud/src/agents.
    const agentFilePaths = await listAgentFiles(agentsDirectoryBeside(this.storesDirectoryPath));
    // Steps live beside the stores too: dev/cloud/src/steps.
    const stepFilePaths = await listStepFiles(stepsDirectoryBeside(this.storesDirectoryPath));
    // Feeds live beside the stores too: dev/cloud/src/feeds.
    const feedFilePaths = await listFeedFiles(feedsDirectoryBeside(this.storesDirectoryPath));
    // Workflows live beside the stores too: dev/cloud/src/workflows.
    const workflowFilePaths = await listWorkflowFiles(workflowsDirectoryBeside(this.storesDirectoryPath));
    const workflowVersionsFilePaths = await listWorkflowVersionsFiles(workflowsDirectoryBeside(this.storesDirectoryPath));
    // Case categories live beside the stores too: dev/cloud/src/cases/categories.ts.
    const caseCategoriesFilePaths = await listCaseCategoriesFiles(casesDirectoryBeside(this.storesDirectoryPath));
    // WhatsApp templates live beside the stores too: dev/cloud/src/templates.
    const whatsappTemplateFilePaths = await listWhatsAppTemplateFiles(templatesDirectoryBeside(this.storesDirectoryPath));
    const presetFilePaths = await this.resolvePresetFilePaths();
    const backend = this.parent.getConfig().backendCommunication;
    const s3ClientFactory = this.parent.getConfig().config.s3ClientFactory;
    const interactor = new PushCloudTasks(
      new BundleBuilder({ maxEntryPointsPerBuild: MAX_BUNDLE_ENTRY_POINTS_PER_BUILD }),
      new WriterApiCloudApiUploadCredentialsRepo(backend),
      new DeployBucketS3Uploader(s3ClientFactory),
      new WriterApiCloudApiDeployTriggerRepo(backend),
      new AwaitCloudDeployOutcome(new WriterApiCloudApiDeployStatusRepo(backend)),
      new ReadCloudDescriptor(new EsbuildCloudDescriptorRunner({
        timeoutMs: CLOUD_DESCRIPTOR_TIMEOUT_MS,
        nodeExecutablePath: process.execPath,
        temporaryRootDirectory: os.tmpdir(),
      })),
      new FindUndeclaredEnvironmentReads(new FileSystemScaffoldingRepo()),
      new CheckAgentBundles(new ChildProcessAgentBundleLoader({
        timeoutMs: AGENT_BUNDLE_LOAD_TIMEOUT_MS,
        nodeExecutablePath: process.execPath,
        temporaryRootDirectory: os.tmpdir(),
      })),
      cloudLambdaNamesOf,
      this.parent.siteEnvironmentRepo,
    );
    const input: PushCloudTasksInput = {
      siteId: this.siteId,
      taskFiles,
      storeFilePaths,
      userPoolFilePaths,
      chartFilePaths,
      ledgerFilePaths,
      fileFilePaths,
      ...(toolFilePaths.length > 0 ? { toolFilePaths } : {}),
      ...(skillFilePaths.length > 0 ? { skillFilePaths } : {}),
      ...(skillFolders.length > 0 ? { skillFolders } : {}),
      ...(connectorFilePaths.length > 0 ? { connectorFilePaths } : {}),
      ...(agentFilePaths.length > 0 ? { agentFilePaths } : {}),
      ...(stepFilePaths.length > 0 ? { stepFilePaths } : {}),
      feedFilePaths,
      ...(workflowFilePaths.length > 0 ? { workflowFilePaths } : {}),
      ...(workflowVersionsFilePaths.length > 0 ? { workflowVersionsFilePaths } : {}),
      ...(caseCategoriesFilePaths.length > 0 ? { caseCategoriesFilePaths } : {}),
      ...(whatsappTemplateFilePaths.length > 0 ? { whatsappTemplateFilePaths } : {}),
      ...(presetFilePaths.length > 0 ? { presetFilePaths } : {}),
      storesDirectoryPath: this.storesDirectoryPath,
      // Without a walde.json above the sources, the files are named from the working directory.
      projectRootPath: realpathSync(findWorkspaceRootDirectory(path.dirname(this.storesDirectoryPath)) ?? process.cwd()),
      ...(this.onNewRequiredEntries !== undefined ? { onNewRequiredEntries: this.onNewRequiredEntries } : {}),
      ...(this.onUndeclaredReads !== undefined ? { onUndeclaredReads: this.onUndeclaredReads } : {}),
      ...(this.firstDeploy !== undefined ? { firstDeploy: this.firstDeploy } : {}),
    };
    return await interactor.execute(input);
  }

  /**
   * The store files of the stores directory, enumerated with the rule the
   * task directories use. A missing directory means no stores.
   */
  private async resolveStoreFilePaths(): Promise<string[]> {
    const storeFilePaths = await listStoreFiles(this.storesDirectoryPath);
    debugLog('Stores directory enumerated', {
      storesDirectoryPath: this.storesDirectoryPath,
      resolvedCount: storeFilePaths.length,
      resolvedNames: storeFilePaths,
    });
    return storeFilePaths;
  }

  /** The preset files of the presets directory. A missing directory means no presets. */
  private async resolvePresetFilePaths(): Promise<string[]> {
    const presetFilePaths = await listPresetFiles(this.presetsDirectoryPath);
    debugLog('Presets directory enumerated', {
      presetsDirectoryPath: this.presetsDirectoryPath,
      resolvedCount: presetFilePaths.length,
      resolvedNames: presetFilePaths,
    });
    return presetFilePaths;
  }

  /** The user pool files of the user pools directory. A missing directory means no user pools. */
  private async resolveUserPoolFilePaths(): Promise<string[]> {
    const userPoolFilePaths = await listUserPoolFiles(this.userPoolsDirectoryPath);
    debugLog('User pools directory enumerated', {
      userPoolsDirectoryPath: this.userPoolsDirectoryPath,
      resolvedCount: userPoolFilePaths.length,
      resolvedNames: userPoolFilePaths,
    });
    return userPoolFilePaths;
  }
}
