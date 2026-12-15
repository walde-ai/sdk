import { SNSClient } from '@aws-sdk/client-sns';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { bindApiCallerReader } from '@/sdk/domain/entities/api-caller-slot';
import { bindWaldeHandlerCloudFactory } from '@/sdk/domain/entities/grant/handler-cloud-binding';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { IApiCallerContext } from '@/sdk/domain/ports/out/api-caller-context';
import {
  getActiveConfigurationSource,
  setActiveConfigurationSource,
  type IConfigurationSource,
} from '@/sdk/domain/ports/out/configuration-source';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import type { IWaldeHandlerCloud } from '@/sdk/domain/ports/out/handler-cloud-factory';
import type { IUserPoolConfigSource } from '@/sdk/domain/ports/out/user-pool-config-source';
import type { IUserPoolKeySource } from '@/sdk/domain/ports/out/user-pool-key-source';
import {
  IWaldeCloudConfigSource,
  WaldeCloudLoadedConfig,
} from '@/sdk/domain/ports/out/walde-cloud-config-source';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { CognitoJwksKeySource } from '@/sdk/infra/adapters/auth/cognito-jwks-key-source';
import { EnvUserPoolConfigSource } from '@/sdk/infra/adapters/auth/env-user-pool-config-source';
import { NodeApiCallerContext } from '@/sdk/infra/adapters/auth/node-api-caller-context';
import { ConsoleEventPublisher } from '@/sdk/infra/adapters/console-event-publisher';
import { EnvWaldeCloudConfigSource } from '@/sdk/infra/adapters/env-walde-cloud-config-source';
import { LambdaConfigurationSource } from '@/sdk/infra/adapters/lambda-configuration-source';
import { SnsEventPublisher } from '@/sdk/infra/adapters/sns-event-publisher';
import { DynamoDBStoreEngineFactory } from '@/sdk/infra/adapters/store/dynamodb-store-engine-factory';
import { CognitoUserPoolAdminEngineFactory } from '@/sdk/infra/adapters/user-pool/cognito-user-pool-admin-engine-factory';
import { EnvUserPoolDirectory } from '@/sdk/infra/adapters/user-pool/env-user-pool-directory';
import { LOCAL_NOTIFICATION_TOPIC_ARN } from '@/sdk/infra/dev/local-notification-relay';
import { WaldeCloudRelay } from '@/sdk/infra/futures/walde-cloud-future';
import type { WaldeCloudResolved } from '@/sdk/infra/futures/walde-cloud-future';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';

export interface WaldeCloudConfig {
  topicArn?: string;
  tenantId?: string;
  publisher?: IEventPublisher;
}

export interface WaldeAuthSources {
  readonly configSource: IUserPoolConfigSource;
  readonly keySource: IUserPoolKeySource;
}

// Install the Lambda runtime configuration source as the default in Node.
setActiveConfigurationSource(new LambdaConfigurationSource());

// Bind the Node AsyncLocalStorage caller context so `this.user()` reads the
// running request's verified caller in Lambdas and under `walde dev`.
const defaultApiCallerContext = new NodeApiCallerContext();
bindApiCallerReader(() => defaultApiCallerContext.current());

export function getDefaultApiCallerContext(): IApiCallerContext {
  return defaultApiCallerContext;
}

function createDeployedAuthSources(): WaldeAuthSources {
  return {
    configSource: new EnvUserPoolConfigSource(() => process.env.WALDE_USER_POOLS),
    keySource: new CognitoJwksKeySource({
      fetchFn: (input, init) => globalThis.fetch(input, init),
      nowMs: () => Date.now(),
    }),
  };
}

let defaultAuthSources: WaldeAuthSources = createDeployedAuthSources();

/**
 * Composition seam for Cloud API runtime auth verification (`WALDE_USER_POOLS`
 * and Cognito JWKS in AWS Lambda; local pool identity and in-process signing
 * keys under `walde dev`). Package-internal.
 */
export function setDefaultWaldeAuthSources(sources: WaldeAuthSources): void {
  defaultAuthSources = sources;
}

export function getDefaultWaldeAuthSources(): WaldeAuthSources {
  return defaultAuthSources;
}

export function resetDefaultWaldeAuthSources(): void {
  defaultAuthSources = createDeployedAuthSources();
}

let defaultConfigSource: IWaldeCloudConfigSource = new EnvWaldeCloudConfigSource();

export function setDefaultWaldeCloudConfigSource(source: IWaldeCloudConfigSource): void {
  defaultConfigSource = source;
}

let defaultStoreEngineFactory: IStoreEngineFactory = new DynamoDBStoreEngineFactory();

export function setDefaultWaldeStoreEngineFactory(factory: IStoreEngineFactory): void {
  defaultStoreEngineFactory = factory;
}

function createDeployedUserPoolAdminEngineFactory(): IUserPoolAdminEngineFactory {
  return new CognitoUserPoolAdminEngineFactory({
    directory: new EnvUserPoolDirectory(() => process.env.WALDE_USER_POOLS),
  });
}

let defaultUserPoolAdminEngineFactory: IUserPoolAdminEngineFactory =
  createDeployedUserPoolAdminEngineFactory();

export function setDefaultWaldeUserPoolAdminEngineFactory(
  factory: IUserPoolAdminEngineFactory,
): void {
  defaultUserPoolAdminEngineFactory = factory;
}

export function resetDefaultWaldeUserPoolAdminEngineFactory(): void {
  defaultUserPoolAdminEngineFactory = createDeployedUserPoolAdminEngineFactory();
}

// Bind the handler-cloud factory at module load so `this.cloud()` resolves
// through the active store and user-pool admin engine factories in Lambdas
// and under `walde dev`.
bindWaldeHandlerCloudFactory({
  create: (grants: WaldeGrantSet): IWaldeHandlerCloud =>
    new WaldeHandlerCloud(
      grants,
      (): IStoreEngineFactory => defaultStoreEngineFactory,
      (): IUserPoolAdminEngineFactory => defaultUserPoolAdminEngineFactory,
    ),
});

/**
 * Composition seam for the runtime configuration source (`this.env`,
 * `MakeWaldeCloud().variable`, `secret`, and `load`). The dev server calls
 * this with `LocalConfigurationSource` before any user handler module loads.
 * Package-internal: the SDK's public entry points do not expose it.
 */
export function setDefaultWaldeConfigurationSource(source: IConfigurationSource): void {
  setActiveConfigurationSource(source);
}

export function MakeWaldeCloud(config?: WaldeCloudConfig): WaldeCloudRelay {
  const publisherResolver = (): WaldeCloudResolved => {
    const loaded: WaldeCloudLoadedConfig = defaultConfigSource.load();
    const topicArn = config?.publisher ? '__injected-publisher__' : config?.topicArn ?? loaded.topicArn ?? '';
    const tenantId = config?.tenantId ?? loaded.tenantId ?? '';

    if (!topicArn || topicArn.trim() === '') {
      throw new WaldeConfigurationError(
        'WALDE_NOTIFICATION_TOPIC_ARN is not configured. MakeWaldeCloud requires a site notification topic ARN.',
        { hint: 'The deploy path injects WALDE_NOTIFICATION_TOPIC_ARN into every user Cloud Lambda.' },
      );
    }
    if (!tenantId || tenantId.trim() === '') {
      throw new WaldeConfigurationError(
        'WALDE_TENANT_ID is not configured. MakeWaldeCloud requires a tenant id.',
      );
    }

    const publisher: IEventPublisher = config?.publisher
      ? config.publisher
      : topicArn === LOCAL_NOTIFICATION_TOPIC_ARN
        ? new ConsoleEventPublisher()
        : new SnsEventPublisher(new SNSClient({}), topicArn);
    return { publisher, tenantId };
  };

  return new WaldeCloudRelay(
    publisherResolver,
    (): IConfigurationSource => getActiveConfigurationSource(),
  );
}
