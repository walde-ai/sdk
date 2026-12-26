import type { CloudLambdaNames } from '@/sdk/domain/entities/shared-lambda';
import type { CloudApiDeployResult } from '@/sdk/domain/entities/cloud-api-deploy-result';
import { WaldeError } from '@/sdk/domain/errors';
import type { CheckAgentBundles } from '@/sdk/domain/interactors/cloud/check-agent-bundles';
import type { IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import type { IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import type { FindUndeclaredEnvironmentReads } from '@/sdk/domain/interactors/cloud/find-undeclared-environment-reads';
import type { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type { Result } from '@/std';
import type { AwaitCloudDeployOutcome } from './await-cloud-deploy-outcome';
import { PushCloudTasks } from './push-cloud-tasks';

export interface PushCloudApisInput {
  siteId: string;
  /** The handler files to push, each read from the legacy APIs directory. */
  filePaths: string[];
  /** The store files of the stores directory; empty when the directory is missing. */
  storeFilePaths: string[];
  /** The user pool files of the user-pools directory; empty when the directory is missing. */
  userPoolFilePaths: string[];
  /**
   * The stores directory, existing or not. Its cloud package is where the
   * project's modules are evaluated from.
   */
  storesDirectoryPath: string;
  /** The project's root: the directory the reported files are named from. */
  projectRootPath: string;
}

/**
 * `PushCloudApis` is the name the push of cloud code carried while every
 * task was a Cloud API. It delegates to `PushCloudTasks`, reading every
 * file it is given as a handler of the legacy APIs directory, so a caller
 * that names it pushes exactly what it always did.
 */
export class PushCloudApis {
  private readonly push: PushCloudTasks;

  constructor(
    bundleBuilder: IBundleBuilder,
    credentialsProvider: IDeployBucketCredentialsProvider,
    uploader: IDeployBucketUploader,
    deployTrigger: ICloudApiDeployTrigger,
    deployOutcome: AwaitCloudDeployOutcome,
    descriptorReader: ReadCloudDescriptor,
    undeclaredReadsFinder: FindUndeclaredEnvironmentReads,
    agentBundlesChecker: Pick<CheckAgentBundles, 'execute'>,
    lambdaNamesOf: (siteId: string) => CloudLambdaNames,
    siteEnvironmentRepo?: SiteEnvironmentRepository,
  ) {
    this.push = new PushCloudTasks(
      bundleBuilder,
      credentialsProvider,
      uploader,
      deployTrigger,
      deployOutcome,
      descriptorReader,
      undeclaredReadsFinder,
      agentBundlesChecker,
      lambdaNamesOf,
      siteEnvironmentRepo,
    );
  }

  async execute(input: PushCloudApisInput): Promise<Result<CloudApiDeployResult, WaldeError>> {
    return await this.push.execute({
      siteId: input.siteId,
      taskFiles: input.filePaths.map((filePath) => ({ filePath, sourceKind: 'apis' as const })),
      storeFilePaths: input.storeFilePaths,
      userPoolFilePaths: input.userPoolFilePaths,
      storesDirectoryPath: input.storesDirectoryPath,
      projectRootPath: input.projectRootPath,
    });
  }
}
