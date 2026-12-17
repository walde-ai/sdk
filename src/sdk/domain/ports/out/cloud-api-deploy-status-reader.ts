import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';

export interface ReadCloudApiDeployStatusInput {
  siteId: string;
  deployId: string;
}

/** Reads where one cloud code deploy of a site stands. */
export interface ICloudApiDeployStatusReader {
  read(input: ReadCloudApiDeployStatusInput): Promise<CloudDeployStatus>;
}
