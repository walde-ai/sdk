import { WaldeConfigurationError } from '@/sdk/domain/errors';

export interface FeedSigningRequest {
  readonly host: string;
  readonly path: string;
  readonly body: string;
}

/** Answers the headers that authorize one publication. */
export interface FeedRequestSigner {
  sign(request: FeedSigningRequest): Promise<Readonly<Record<string, string>>>;
}

/** The two modules the signature needs, loaded at the first publication so a task without a feed never loads them. */
export interface SigV4Modules {
  readonly SignatureV4: typeof import('@smithy/signature-v4').SignatureV4;
  readonly Sha256: typeof import('@aws-crypto/sha256-js').Sha256;
}

export async function loadSigV4Modules(): Promise<SigV4Modules> {
  const [{ SignatureV4 }, { Sha256 }] = await Promise.all([
    import('@smithy/signature-v4'),
    import('@aws-crypto/sha256-js'),
  ]);
  return { SignatureV4, Sha256 };
}

const APPSYNC_SERVICE = 'appsync';

export interface SigV4FeedRequestSignerDependencies {
  readonly readEnvironment: (name: string) => string | undefined;
  readonly loadModules: () => Promise<SigV4Modules>;
}

/** Signs with SigV4 for AppSync, with the credentials and the region of the running Lambda. */
export class SigV4FeedRequestSigner implements FeedRequestSigner {
  constructor(private readonly dependencies: SigV4FeedRequestSignerDependencies) {}

  async sign(request: FeedSigningRequest): Promise<Readonly<Record<string, string>>> {
    const { SignatureV4, Sha256 } = await this.dependencies.loadModules();
    const signer = new SignatureV4({
      service: APPSYNC_SERVICE,
      region: this.required('AWS_REGION'),
      credentials: {
        accessKeyId: this.required('AWS_ACCESS_KEY_ID'),
        secretAccessKey: this.required('AWS_SECRET_ACCESS_KEY'),
        sessionToken: this.dependencies.readEnvironment('AWS_SESSION_TOKEN'),
      },
      sha256: Sha256,
    });
    const signed = await signer.sign({
      method: 'POST',
      protocol: 'https:',
      hostname: request.host,
      path: request.path,
      headers: { host: request.host, 'content-type': 'application/json' },
      body: request.body,
    });
    // `fetch` writes the host header itself and refuses one it is given.
    const { host: _host, ...headers } = signed.headers;
    return headers;
  }

  private required(name: string): string {
    const value = this.dependencies.readEnvironment(name);
    if (value === undefined || value === '') {
      throw new WaldeConfigurationError(`${name} is not set, so a message to a feed cannot be signed.`, { variable: name });
    }
    return value;
  }
}
