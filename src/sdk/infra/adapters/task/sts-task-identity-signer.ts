import { loadSigV4Modules, type SigV4Modules } from '@/sdk/infra/adapters/feeds/feed-request-signer';

/** What `POST /v1/task/token` takes: a `GetCallerIdentity` request that the task signed and did not send. */
export interface SignedTaskIdentity {
  readonly authorization: string;
  /** `20261227T091355Z` */
  readonly date: string;
  readonly securityToken: string;
}

export interface TaskIdentityRequest {
  /** The API of the Walde environment that the signature is for. No other one can use it. */
  readonly audience: string;
  readonly signedAt: Date;
}

export interface ITaskIdentitySigner {
  sign(request: TaskIdentityRequest): Promise<SignedTaskIdentity>;
}

interface RoleCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
}

/** The STS client as the signer uses it: it knows the region and finds the credentials, and sends nothing. */
export interface StsClientConfig {
  region(): Promise<string>;
  credentials(): Promise<RoleCredentials>;
}

export interface TaskIdentityModules extends SigV4Modules {
  readonly STSClient: new (config: Record<string, never>) => { readonly config: StsClientConfig };
}

/** Loads both modules at the first call on cases, so a task without cases never loads them. */
export async function loadTaskIdentityModules(): Promise<TaskIdentityModules> {
  const [{ STSClient }, signing] = await Promise.all([import('@aws-sdk/client-sts'), loadSigV4Modules()]);
  return { ...signing, STSClient: STSClient as unknown as TaskIdentityModules['STSClient'] };
}

const GET_CALLER_IDENTITY = 'Action=GetCallerIdentity&Version=2011-06-15';
const CONTENT_TYPE = 'application/x-www-form-urlencoded; charset=utf-8';

/**
 * Signs with the credentials of the role that the code runs under, in a
 * Lambda and in a container. The secret key never leaves the process. The
 * platform refuses a signature that covers more or fewer headers than these.
 */
export class StsTaskIdentitySigner implements ITaskIdentitySigner {
  private config: StsClientConfig | null = null;

  constructor(private readonly dependencies: { readonly loadModules: () => Promise<TaskIdentityModules> }) {}

  async sign({ audience, signedAt }: TaskIdentityRequest): Promise<SignedTaskIdentity> {
    const { STSClient, SignatureV4, Sha256 } = await this.dependencies.loadModules();
    // The client keeps the credentials and renews them when they expire.
    this.config ??= new STSClient({}).config;
    const [region, credentials] = await Promise.all([this.config.region(), this.config.credentials()]);
    const hostname = `sts.${region}.amazonaws.com`;
    // Without `applyChecksum: false` the signature also covers `x-amz-content-sha256`.
    const signer = new SignatureV4({ service: 'sts', region, credentials, sha256: Sha256, applyChecksum: false });
    const { headers } = await signer.sign({
      method: 'POST',
      protocol: 'https:',
      hostname,
      path: '/',
      headers: { host: hostname, 'content-type': CONTENT_TYPE, 'x-walde-audience': audience },
      body: GET_CALLER_IDENTITY,
    }, { signingDate: signedAt });
    return { authorization: headers.authorization, date: headers['x-amz-date'], securityToken: headers['x-amz-security-token'] ?? '' };
  }
}
