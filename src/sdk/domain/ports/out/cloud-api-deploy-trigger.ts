export interface TriggerCloudApiDeployInput {
  siteId: string;
  manifestEtag: string;
}

/** What the platform answers when it accepts a deploy: the id its outcome is read by. */
export interface TriggeredCloudApiDeploy {
  deployId: string;
}

export interface ICloudApiDeployTrigger {
  trigger(input: TriggerCloudApiDeployInput): Promise<TriggeredCloudApiDeploy>;
}
