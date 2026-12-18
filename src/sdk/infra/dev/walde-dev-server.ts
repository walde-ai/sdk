import { randomUUID } from 'node:crypto';
import * as http from 'http';
import * as path from 'path';
import { realpathSync } from 'fs';
import * as fs from 'fs/promises';
import type { Dirent } from 'fs';
import { pathToFileURL } from 'url';

import { WaldeApi } from '@/sdk/domain/entities/api';
import {
  type CloudApiAuthRule,
  buildPublicManifestApis,
  readApiAuth,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import {
  buildCloudApiAuthSummary,
  renderAuthSummary,
} from '@/sdk/domain/entities/cloud-api-auth-summary';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { ChartDefinitionReader } from '@/sdk/domain/entities/chart-definition-reader';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import { LedgerDefinitionReader } from '@/sdk/domain/entities/ledger-definition-reader';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import {
  UserPoolDefinitionReader,
  resolveDefaultUserPool,
} from '@/sdk/domain/entities/user-pool-definition-reader';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { readApiPermissions } from '@/sdk/domain/interactors/cloud/read-api-permissions';
import { validateCloudPermissions } from '@/sdk/domain/interactors/cloud/validate-cloud-permissions';
import type { RuntimeUserPoolConfig } from '@/sdk/domain/ports/out/user-pool-config-source';
import type { JsonWebKeyMaterial } from '@/sdk/domain/ports/out/user-pool-key-source';
import { SystemClock } from '@/sdk/infra/adapters/auth/system-clock';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { LocalAuthConsole } from '@/sdk/infra/dev/auth/local-auth-console';
import { LocalAuthServer } from '@/sdk/infra/dev/auth/local-auth-server';
import { LocalAuthStateStore } from '@/sdk/infra/dev/auth/local-auth-state-store';
import { LocalSigningKeys } from '@/sdk/infra/dev/auth/local-signing-keys';
import { LocalTokenIssuer } from '@/sdk/infra/dev/auth/local-token-issuer';
import { LocalTotp } from '@/sdk/infra/dev/auth/local-totp';
import { LocalUserPoolIdentity } from '@/sdk/infra/dev/auth/local-user-pool-identity';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { reservedHttpApiRouteReason } from '@/sdk/domain/entities/task-trigger';
import { kebabToPascal } from '@/sdk/domain/entities/store-definition-reader';
import {
  listChartFiles,
  listLedgerFiles,
  listPresetFiles,
  listStoreFiles,
  listUserPoolFiles,
  presetsDirectoryBeside,
  taskSourceKindOfDirectory,
} from '@/sdk/infra/adapters/cloud-source-files';
import { type PresetDefinition, readPresetModule } from '@/sdk/domain/entities/preset-definition-reader';
import { LocalWaldeCloudConfigSource } from '@/sdk/infra/dev/local-notification-relay';
import { LocalFileStoreEngineFactory } from '@/sdk/infra/dev/local-file-store-engine-factory';
import { LocalFileUserPoolAdminEngineFactory } from '@/sdk/infra/dev/local-file-user-pool-admin-engine-factory';
import {
  LOCAL_USER_POOL_API_VERSION,
  LocalUserPoolStore,
  type LocalUserPoolMetadata,
} from '@/sdk/infra/dev/local-user-pool-store';
import { DotEnvFileParser } from '@/sdk/infra/dev/dot-env-file-parser';
import { LocalConfigurationSource } from '@/sdk/infra/adapters/local-configuration-source';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import type { RuntimeTaskInstance } from '@/sdk/infra/runtime/task-runtime';
import type { LambdaProxyResult } from '@/sdk/infra/runtime/http-api-invocation-adapter';
import {
  setDefaultWaldeAuthSources,
  setDefaultWaldeCloudConfigSource,
  setDefaultWaldeConfigurationSource,
  setDefaultWaldeStoreEngineFactory,
  setDefaultWaldeUserPoolAdminEngineFactory,
} from '@/sdk/make-walde-cloud';

const API_ROUTE_PREFIX = '/_walde/api/';
const USER_POOLS_MANIFEST_PATH = '/_walde/manifests/user-pools.json';

interface WaldeDevServerResponse {
  payload: unknown;
  metadata: Record<string, unknown>;
}

interface LoadedLocalUserPool {
  readonly definition: UserPoolDefinition;
  readonly metadata: LocalUserPoolMetadata;
  readonly identity: LocalUserPoolIdentity;
  readonly store: LocalUserPoolStore;
  readonly isDefault: boolean;
}

type TaskConstructor = new () => RuntimeTaskInstance;

/** A task file the server mounts a route for: it instantiates the class per request, as the Lambda cold-starts per invocation. */
interface ServedTask {
  readonly taskConstructor: TaskConstructor;
  readonly taskName: string;
  readonly defaultTaskKind: TaskKind;
  readonly filePath: string;
}

export interface WaldeDevServerTasksParams {
  /**
   * The directories holding the task files, each read by its name: the
   * canonical tasks directory, the legacy `apis` directory, or both. A
   * missing directory holds none.
   */
  tasksDirectories: readonly string[];
  /** The directory holding the store files, one file per store; a missing directory means no stores. */
  storesDirectory: string;
  /** The directory every store's local data lives under, one sub-directory per store. */
  localStoreRoot: string;
  /** The directory holding the user pool files, one file per pool; a missing directory means no user pools. */
  userPoolsDirectory: string;
  /** The directory every user pool's local data lives under, one sub-directory per pool. */
  localUserPoolRoot: string;
  /**
   * The directory holding the preset files, one file per preset; `presets`
   * beside the user pools directory when omitted, and a missing directory
   * means no presets.
   */
  presetsDirectory?: string;
  /** The git-ignored local configuration file (dev/cloud/.env.local). */
  environmentFile: string;
  port: number;
}

/** The parameters the server took while every task was a Cloud API: one APIs directory. */
export interface WaldeDevServerLegacyParams {
  /** The directory holding the Cloud API handlers, one file per route. */
  apisDirectory: string;
  /** The directory holding the store files, one file per store; a missing directory means no stores. */
  storesDirectory: string;
  /** The directory every store's local data lives under, one sub-directory per store. */
  localStoreRoot: string;
  /** The directory holding the user pool files, one file per pool; a missing directory means no user pools. */
  userPoolsDirectory: string;
  /** The directory every user pool's local data lives under, one sub-directory per pool. */
  localUserPoolRoot: string;
  /** The git-ignored local configuration file (dev/cloud/.env.local). */
  environmentFile: string;
  port: number;
}

export type WaldeDevServerParams = WaldeDevServerTasksParams | WaldeDevServerLegacyParams;

function isLegacyParams(params: WaldeDevServerParams): params is WaldeDevServerLegacyParams {
  return 'apisDirectory' in params;
}

/**
 * The real path of a path that may not exist yet, as the local store
 * directories do not before the first write: the nearest existing ancestor
 * is resolved and the missing segments are appended to it.
 */
function realPathThroughMissing(targetPath: string): string {
  let current = path.resolve(targetPath);
  const missing: string[] = [];
  while (true) {
    try {
      return path.join(realpathSync.native(current), ...missing);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return targetPath;
      }
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * The local server behind `walde dev`. It mounts every API task of the task
 * directories at `/_walde/api/<task-name>` and delegates each request to the
 * same task runtime a deployed Lambda runs, so the request contract — raw
 * body, schema validation, response envelope and headers — has exactly one
 * implementation.
 */
export class WaldeDevServer {
  private readonly tasksDirectories: readonly string[];
  private readonly servedTasks: Map<string, ServedTask>;
  private readonly routeAuthRules: Map<string, CloudApiAuthRule>;
  private localUserPools: readonly LoadedLocalUserPool[] = [];
  private presets: readonly PresetDefinition[] = [];
  private localAuthServer: LocalAuthServer | null = null;
  private httpServer: http.Server | null = null;

  constructor(private readonly params: WaldeDevServerParams) {
    this.tasksDirectories = isLegacyParams(params) ? [params.apisDirectory] : params.tasksDirectories;
    this.servedTasks = new Map<string, ServedTask>();
    this.routeAuthRules = new Map<string, CloudApiAuthRule>();
  }

  async start(): Promise<void> {
    this.configureLocalNotificationRelay();
    await this.configureLocalEnvironment();
    this.presets = await this.loadPresets();
    const storeDefinitions = await this.loadStores();
    const chartDefinitions = await this.loadCharts();
    const ledgerDefinitions = await this.loadLedgers(chartDefinitions);
    this.localUserPools = await this.loadUserPools();
    const signingKeys = new LocalSigningKeys({
      localUserPoolRoot: this.params.localUserPoolRoot,
    });
    this.installLocalAuthSources(this.localUserPools, signingKeys);
    this.localAuthServer = this.buildLocalAuthServer(this.localUserPools, signingKeys);
    await this.localAuthServer.initialize();
    await this.loadTasks();
    this.validateRoutePermissions(storeDefinitions, chartDefinitions, ledgerDefinitions);
    this.validateAndSummarizeRouteAuth();

    const server = http.createServer(async (request, response) => {
      await this.handleRequest(request, response);
    });
    this.httpServer = server;

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.params.port, () => {
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (this.httpServer === null) {
      return;
    }
    const server = this.httpServer;
    this.httpServer = null;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  /**
   * Stand in for the deploy path's notification configuration so the
   * documented no-argument `MakeWaldeCloud()` works locally: the deploy path
   * injects `WALDE_NOTIFICATION_TOPIC_ARN` / `WALDE_TENANT_ID` into every
   * user Cloud Lambda, and this process runs the same handlers with neither
   * set — every local notification would otherwise fail with a
   * `WaldeConfigurationError`. The local sentinel source is injected through
   * the factory's composition seam (dependency injection — the environment
   * is never written), so the environment-loading code is not exercised in
   * local dev; the sentinel ARN it carries routes publishes to the
   * log-based `ConsoleEventPublisher` (see `local-notification-relay.ts`).
   * A developer who exported a real topic ARN keeps the environment
   * source — the real (SNS) publish path.
   */
  private configureLocalNotificationRelay(): void {
    if (process.env.WALDE_NOTIFICATION_TOPIC_ARN) {
      console.log(
        'Notification relay: WALDE_NOTIFICATION_TOPIC_ARN is set in the environment; MakeWaldeCloud() will publish to it.'
      );
      return;
    }

    setDefaultWaldeCloudConfigSource(new LocalWaldeCloudConfigSource());
    console.log(
      'Notification relay: local mode — MakeWaldeCloud() notifications are logged to this console instead of emailed.'
    );
  }

  /**
   * Reads `dev/cloud/.env.local` (when present) and installs
   * `LocalConfigurationSource` so declared variables and secrets resolve
   * without touching `process.env` or calling AWS Parameter Store. Never
   * prints any value.
   */
  private async configureLocalEnvironment(): Promise<void> {
    const parser = new DotEnvFileParser();
    const parsed = await parser.readFile(this.params.environmentFile);
    const shownPath = this.displayPath(this.params.environmentFile);
    setDefaultWaldeConfigurationSource(
      new LocalConfigurationSource({
        entries: parsed.entries,
        localFilePath: shownPath,
      }),
    );
    if (!parsed.exists) {
      console.log(`Local environment: no local configuration file found (${shownPath}).`);
      return;
    }
    const nameList = parsed.names.length > 0 ? parsed.names.join(', ') : '(empty)';
    console.log(`Local environment: loaded ${parsed.names.length} entries from ${shownPath} (${nameList})`);
  }

  /**
   * Load every store file with the rule the task directories use and
   * validate each with the same reader the push uses, so a store the push
   * would refuse never starts under `walde dev` either. The local engine is
   * installed through the composition seam before any handler module loads,
   * serving exactly the stores this directory defines: a handler naming any
   * other store is refused by name when its operation resolves.
   */
  private async loadStores(): Promise<StoreDefinition[]> {
    const reader = new StoreDefinitionReader();
    const definitions: StoreDefinition[] = [];
    const filesByName = new Map<string, string>();

    for (const filePath of await listStoreFiles(this.params.storesDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      this.claimName(filesByName, 'store', definition.name, filePath);
      definitions.push(definition);
      console.log(`Local store: ${definition.name} (${this.displayPath(path.join(this.params.localStoreRoot, definition.name))})`);
    }
    // A store a preset lists joins the project's stores, counted once by
    // class identity.
    for (const preset of this.presets) {
      for (const storeClass of preset.stores) {
        if (definitions.some((definition) => definition.storeClass === storeClass)) {
          continue;
        }
        const definition = this.namingPresetFile(preset, () => reader.fromClass(storeClass));
        this.claimName(filesByName, 'store', definition.name, preset.filePath);
        definitions.push(definition);
        console.log(`Local store: ${definition.name} from preset ${preset.name} (${this.displayPath(path.join(this.params.localStoreRoot, definition.name))})`);
      }
    }

    setDefaultWaldeStoreEngineFactory(new LocalFileStoreEngineFactory({ root: this.params.localStoreRoot, definitions }));
    return definitions;
  }

  /**
   * Load every chart file of `dev/cloud/src/charts`, beside the stores
   * directory, with the reader the push uses. A chart's accounts live in the
   * local engine under `<localStoreRoot>/.chart/<name>`, which the local
   * factory already serves for any resource kind other than `store`.
   */
  private async loadCharts(): Promise<ChartDefinition[]> {
    const reader = new ChartDefinitionReader();
    const definitions: ChartDefinition[] = [];
    const chartsDirectory = path.join(path.dirname(this.params.storesDirectory), 'charts');
    for (const filePath of await listChartFiles(chartsDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      definitions.push(definition);
      console.log(`Local chart: ${definition.name} (${this.displayPath(path.join(this.params.localStoreRoot, '.chart', definition.name))})`);
    }
    return definitions;
  }

  /**
   * Load every ledger file of `dev/cloud/src/ledgers`, beside the stores
   * directory, with the reader the push uses, and refuse a ledger whose
   * chart is not one of the loaded chart classes. A ledger's journal and
   * balances live in the local engine under `<localStoreRoot>/.ledger/`.
   */
  private async loadLedgers(chartDefinitions: readonly ChartDefinition[]): Promise<LedgerDefinition[]> {
    const reader = new LedgerDefinitionReader();
    const definitions: LedgerDefinition[] = [];
    const ledgersDirectory = path.join(path.dirname(this.params.storesDirectory), 'ledgers');
    for (const filePath of await listLedgerFiles(ledgersDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      if (!chartDefinitions.some((chart) => chart.chartClass === definition.chart.chartClass)) {
        throw new WaldeConfigurationError(
          `Ledger file "${filePath}" names the chart class "${definition.chart.chartClass.name}", which is not a chart of the project: a ledger's chart must be the class exported by a file under dev/cloud/src/charts, imported from that file.`,
          { filePath, chartClass: definition.chart.chartClass.name },
        );
      }
      definitions.push(definition);
      console.log(`Local ledger: ${definition.name} on chart ${definition.chart.name} (${this.displayPath(path.join(this.params.localStoreRoot, '.ledger', `${definition.name}-journal`))})`);
    }
    return definitions;
  }

  /**
   * Load every user pool file, apply the default rule and the 10-pool count
   * rule, reconcile each pool's local directory under `localUserPoolRoot`, and
   * log one line per pool before any handler module loads.
   */
  private async loadUserPools(): Promise<LoadedLocalUserPool[]> {
    const reader = new UserPoolDefinitionReader();
    const entries: Array<{ definition: UserPoolDefinition; filePath: string }> = [];

    const filesByName = new Map<string, string>();
    for (const filePath of await listUserPoolFiles(this.params.userPoolsDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      this.claimName(filesByName, 'user pool', definition.name, filePath);
      entries.push({ definition, filePath });
    }
    // A pool a preset lists counts toward the project's pools, once by class
    // identity, before the default rule and the ten-pool cap apply.
    for (const preset of this.presets) {
      for (const poolClass of preset.userPools) {
        if (entries.some((entry) => entry.definition.poolClass === poolClass)) {
          continue;
        }
        const definition = this.namingPresetFile(preset, () => reader.fromClass(poolClass));
        this.claimName(filesByName, 'user pool', definition.name, preset.filePath);
        entries.push({ definition, filePath: preset.filePath });
      }
    }

    const defaultPoolName = resolveDefaultUserPool(
      entries.map(({ definition, filePath }) => ({
        name: definition.name,
        declaredDefault: definition.default,
        filePath: this.displayPath(filePath),
      })),
    );

    const sorted = [...entries].sort((left, right) =>
      left.definition.name.localeCompare(right.definition.name),
    );
    const loaded: LoadedLocalUserPool[] = [];
    for (const { definition } of sorted) {
      const poolDir = path.join(this.params.localUserPoolRoot, definition.name);
      const store = new LocalUserPoolStore(poolDir, definition);
      const metadata = await store.reconcile();
      const identity = new LocalUserPoolIdentity({
        poolName: definition.name,
        userPoolId: metadata.userPoolId,
        clientId: metadata.clientId,
        port: this.params.port,
      });
      loaded.push({
        definition,
        metadata,
        identity,
        store,
        isDefault: defaultPoolName !== null && definition.name === defaultPoolName,
      });
      console.log(`Local user pool: ${definition.name} (${this.displayPath(poolDir)})`);
    }

    setDefaultWaldeUserPoolAdminEngineFactory(
      new LocalFileUserPoolAdminEngineFactory({
        root: this.params.localUserPoolRoot,
        definitions: loaded.map((entry) => entry.definition),
      }),
    );

    return loaded;
  }

  private installLocalAuthSources(
    pools: readonly LoadedLocalUserPool[],
    signingKeys: LocalSigningKeys,
  ): void {
    const poolsByName = new Map<string, RuntimeUserPoolConfig>();
    const poolsByIssuer = new Map<string, string>();
    for (const entry of pools) {
      poolsByName.set(entry.definition.name, {
        name: entry.definition.name,
        userPoolId: entry.identity.userPoolId,
        region: entry.identity.region,
        issuer: entry.identity.issuer,
        clientId: entry.identity.clientId,
      });
      poolsByIssuer.set(entry.identity.issuer, entry.definition.name);
    }

    setDefaultWaldeAuthSources({
      configSource: {
        getPool(poolName: string): RuntimeUserPoolConfig {
          const found = poolsByName.get(poolName);
          if (found === undefined) {
            throw new WaldeConfigurationError(
              `Local dev server has no user pool configuration for '${poolName}'.`,
              { poolName },
            );
          }
          return found;
        },
      },
      keySource: {
        async getKey({ poolName, issuer, kid }): Promise<JsonWebKeyMaterial | null> {
          const resolvedPool = poolsByIssuer.get(issuer) ?? poolName;
          const doc = await signingKeys.jwks(resolvedPool);
          const match = doc.keys.find((key) => key.kid === kid);
          return match ?? null;
        },
      },
    });
  }

  private buildLocalAuthServer(
    pools: readonly LoadedLocalUserPool[],
    signingKeys: LocalSigningKeys,
  ): LocalAuthServer {
    const clock = new SystemClock();
    const srpCrypto = new WebCryptoSrpCrypto();
    return new LocalAuthServer({
      pools: pools.map((entry) => ({
        definition: entry.definition,
        identity: entry.identity,
        store: entry.store,
      })),
      signingKeys,
      tokenIssuer: new LocalTokenIssuer(signingKeys, clock),
      stateStore: new LocalAuthStateStore(),
      totp: new LocalTotp(),
      srpServer: new CognitoSrpServer(srpCrypto),
      srpClient: new CognitoSrpClient(srpCrypto),
      verifierFactory: new SrpVerifierFactory(srpCrypto),
      authConsole: new LocalAuthConsole(),
      clock,
    });
  }

  private buildLocalUserPoolsManifest(): Record<string, unknown> {
    return {
      apiVersion: LOCAL_USER_POOL_API_VERSION,
      pools: this.localUserPools.map(({ definition, identity, isDefault }) => ({
        name: definition.name,
        default: isDefault,
        region: identity.region,
        userPoolId: identity.userPoolId,
        clientId: identity.clientId,
        endpoint: identity.endpoint,
        selfSignUp: definition.selfSignUp,
        mfa: definition.mfa,
        passwordPolicy: { ...definition.passwordPolicy },
        attributes: definition.attributes.map((attribute) => ({
          name: attribute.name,
          claim: attribute.cognitoName,
          type: attribute.type,
          required: attribute.required,
        })),
        // The local OAuth endpoints stand in for the Cognito domain of a pool with an identity provider.
        federation: definition.identityProviders.map((provider) => ({
          provider: provider.kind,
          authorizeUrl: `${identity.endpoint}/oauth2/authorize`,
          tokenUrl: `${identity.endpoint}/oauth2/token`,
          callbackPath: definition.oauthCallbackPath,
        })),
      })),
      apis: buildPublicManifestApis(
        [...this.routeAuthRules.entries()].map(([name, auth]) => ({ name, auth })),
      ),
    };
  }

  /**
   * A path as the developer reads it: relative to the working directory
   * when it lies inside it — `walde dev` runs the server from the workspace
   * root — and absolute otherwise. The server knows nothing about the
   * workspace beyond the directories it was given.
   */
  private displayPath(targetPath: string): string {
    // Both sides are resolved to their real paths: a working directory
    // reached through a symlink, as a temporary directory often is, would
    // otherwise look unrelated to a path inside it.
    const cwd = realPathThroughMissing(process.cwd());
    const target = realPathThroughMissing(targetPath);
    const relative = path.relative(cwd, target);
    return relative === '' || relative.startsWith('..') ? targetPath : relative.split(path.sep).join('/');
  }

  /**
   * Every task file of the task directories, loaded by URL and matched to
   * its route name: `.ts` files, `index.ts` excluded, the rule the stores
   * directory uses too. A task is the export named after its file in
   * PascalCase; a file of the legacy directory that exports its handler
   * under another name is still found, as it always was. Two files naming
   * one task cannot both be served at one route, so the server refuses to
   * start and names both. Only an API task has a route here: `walde dev`
   * has no scheduler and no event source, so a task of another kind is
   * listed and left unmounted. An API task whose route API Gateway reserves
   * (`ping`, `sping`) refuses the start, as the push refuses it.
   */
  private async loadTasks(): Promise<void> {
    const filesByName = new Map<string, string>();
    await this.loadTaskFiles(filesByName);
    this.loadPresetApis(filesByName);
  }

  /**
   * Read every preset file of the presets directory with the reader the push
   * uses, so a preset the push would refuse never starts under `walde dev`.
   */
  private async loadPresets(): Promise<PresetDefinition[]> {
    const presetsDirectory = (isLegacyParams(this.params) ? undefined : this.params.presetsDirectory)
      ?? presetsDirectoryBeside(this.params.userPoolsDirectory);
    const presets: PresetDefinition[] = [];
    for (const filePath of await listPresetFiles(presetsDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const preset = readPresetModule(loadedModule as object, filePath);
      presets.push(preset);
      console.log(`Local preset: ${preset.name} (${this.displayPath(filePath)})`);
    }
    return presets;
  }

  /**
   * Mount every API a preset contributes at `/_walde/api/<preset>-<key>`,
   * the route the deployed task serves. A task file of the same name is
   * refused, as the push refuses it.
   */
  private loadPresetApis(filesByName: Map<string, string>): void {
    for (const preset of this.presets) {
      for (const api of preset.apis) {
        this.claimName(filesByName, 'task', api.name, preset.filePath);
        const reservedReason = reservedHttpApiRouteReason(api.name);
        if (reservedReason !== null) {
          throw new WaldeConfigurationError(
            `The API ${api.name} of the preset ${this.displayPath(preset.filePath)} cannot be served: ${reservedReason}`,
            { file: preset.filePath, routeName: api.name },
          );
        }
        this.servedTasks.set(api.name, {
          taskConstructor: api.apiClass as unknown as TaskConstructor,
          taskName: api.name,
          defaultTaskKind: 'api',
          filePath: preset.filePath,
        });
      }
    }
  }

  /** Refuses a second file declaring a store, pool or task name, naming both. */
  private claimName(filesByName: Map<string, string>, kind: string, name: string, filePath: string): void {
    const seen = filesByName.get(name);
    if (seen !== undefined) {
      throw new WaldeConfigurationError(
        `The files "${this.displayPath(seen)}" and "${this.displayPath(filePath)}" both declare the ${kind} "${name}"; a ${kind} name belongs to one file.`,
        { files: [seen, filePath], name },
      );
    }
    filesByName.set(name, filePath);
  }

  /** Runs a reader on a class a preset lists, naming the preset file in a refusal. */
  private namingPresetFile<T>(preset: PresetDefinition, read: () => T): T {
    try {
      return read();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new WaldeConfigurationError(`Preset file "${this.displayPath(preset.filePath)}": ${message}`, {
        filePath: preset.filePath,
      });
    }
  }

  private async loadTaskFiles(filesByName: Map<string, string>): Promise<void> {

    for (const directory of this.tasksDirectories) {
      for (const entry of await this.readTaskDirectory(directory)) {
        if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name === 'index.ts') {
          continue;
        }

        const taskName = entry.name.replace(/\.ts$/, '');
        const filePath = path.join(directory, entry.name);
        const seen = filesByName.get(taskName);
        if (seen !== undefined) {
          throw new WaldeConfigurationError(
            `Two task files name the task "${taskName}": ${this.displayPath(seen)} and ${this.displayPath(filePath)}. A task name is the name of its file and belongs to one file.`,
            { files: [seen, filePath], name: taskName },
          );
        }
        filesByName.set(taskName, filePath);

        const loadedModule: Record<string, unknown> = await import(pathToFileURL(filePath).href);
        const taskConstructor = this.pickTaskConstructor(loadedModule, taskName);
        if (taskConstructor === undefined) {
          console.log(`Local task: ${taskName} exports no task class and is not served (${this.displayPath(filePath)})`);
          continue;
        }

        // A class that extends WaldeApi is an API whatever directory holds
        // it; any other class is read as its directory reads it.
        const extendsWaldeApi = Object.prototype.isPrototypeOf.call(WaldeApi.prototype, taskConstructor.prototype);
        const defaultTaskKind: TaskKind = extendsWaldeApi || taskSourceKindOfDirectory(directory) === 'apis' ? 'api' : 'task';
        if (defaultTaskKind !== 'api') {
          console.log(`Local task: ${taskName} has no trigger walde dev serves, so it is not mounted (${this.displayPath(filePath)})`);
          continue;
        }

        // The deployed site could never serve this route, so the local one
        // refuses it too rather than answer what production cannot.
        const reservedReason = reservedHttpApiRouteReason(taskName);
        if (reservedReason !== null) {
          throw new WaldeConfigurationError(
            `The API task ${this.displayPath(filePath)} cannot be served: ${reservedReason}`,
            { file: filePath, routeName: taskName },
          );
        }

        this.servedTasks.set(taskName, { taskConstructor, taskName, defaultTaskKind, filePath });
      }
    }
  }

  /**
   * Instantiate each loaded route once, read its declared permissions, and
   * cross-check them against the loaded stores using the exact rule set the
   * push runs. Any refusal throws `WaldeConfigurationError` before the server
   * starts listening.
   */
  private validateRoutePermissions(
    storeDefinitions: readonly StoreDefinition[],
    chartDefinitions: readonly ChartDefinition[] = [],
    ledgerDefinitions: readonly LedgerDefinition[] = [],
  ): void {
    const apis = [...this.servedTasks.values()].map((servedTask) => {
      const instance = new servedTask.taskConstructor();
      const permissions = readApiPermissions(instance);
      return {
        name: servedTask.taskName,
        file: this.displayPath(servedTask.filePath),
        permissions,
      };
    });
    validateCloudPermissions(
      storeDefinitions,
      apis,
      this.localUserPools.map((entry) => entry.definition),
      chartDefinitions,
      ledgerDefinitions,
    );
  }

  /**
   * Computes and validates every route's `CloudApiAuthRule` using the exact
   * same `readApiAuth` function the push runs, and logs the auth summary when
   * the project declares user pools.
   */
  private validateAndSummarizeRouteAuth(): void {
    this.routeAuthRules.clear();
    const poolEntries = this.localUserPools.map((entry) => ({
      name: entry.definition.name,
      poolClass: entry.definition.poolClass,
      groups: entry.definition.groups,
      default: entry.isDefault,
    }));

    const summaryInputs: Array<{ readonly name: string; readonly auth: CloudApiAuthRule }> = [];
    for (const servedTask of this.servedTasks.values()) {
      const instance = new servedTask.taskConstructor();
      const rule = readApiAuth({
        apiInstance: instance,
        pools: poolEntries,
        filePath: this.displayPath(servedTask.filePath),
      });
      this.routeAuthRules.set(servedTask.taskName, rule);
      summaryInputs.push({ name: servedTask.taskName, auth: rule });
    }

    const defaultPool = this.localUserPools.find((entry) => entry.isDefault)?.definition.name ?? '';
    if (defaultPool !== '') {
      const summary = buildCloudApiAuthSummary({ defaultPool, apis: summaryInputs });
      const rendered = renderAuthSummary(summary);
      if (rendered.length > 0) {
        for (const line of rendered.split('\n')) {
          console.log(line);
        }
      }
    }
  }

  /** The entries of one task directory; a missing directory holds none. */
  private async readTaskDirectory(directory: string): Promise<readonly Dirent[]> {
    try {
      return await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  /**
   * The class a task file exports: the one named after the file in
   * PascalCase, or — for a file of the legacy directory — the first export
   * that extends `WaldeApi`.
   */
  private pickTaskConstructor(module: Record<string, unknown>, taskName: string): TaskConstructor | undefined {
    const named = module[kebabToPascal(taskName)];
    if (typeof named === 'function') {
      return named as TaskConstructor;
    }

    for (const exportedValue of Object.values(module)) {
      if (typeof exportedValue !== 'function') {
        continue;
      }
      const prototype = (exportedValue as { prototype?: unknown }).prototype;
      if (prototype && Object.prototype.isPrototypeOf.call(WaldeApi.prototype, prototype)) {
        return exportedValue as TaskConstructor;
      }
    }

    return undefined;
  }

  /**
   * Route matching, method handling, and 404s live here; everything else is
   * delegated to the same `WaldeApiHandler` the deployed Lambda runs, so the
   * request-handling contract (raw-body parsing, schema validation, response
   * envelope and headers) has exactly one implementation. Duplicating those
   * rules here is what produced the #939 request-body drift: the dev server
   * and the Lambda runtime were parallel implementations of one contract and
   * they diverged. The dev server now synthesizes an API-Gateway-v2-shaped
   * event carrying the raw body string and maps the returned proxy result
   * (status, headers, JSON body) onto the HTTP response.
   */
  private async handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const requestPath = request.url ?? '/';
    const pathname = requestPath.split('?')[0];
    const method = request.method ?? 'GET';

    if (pathname === USER_POOLS_MANIFEST_PATH && method === 'GET') {
      this.writeRawJsonResponse(response, 200, this.buildLocalUserPoolsManifest());
      this.logRequest(requestPath, 200);
      return;
    }

    if (this.localAuthServer !== null && pathname.startsWith('/_walde/auth/')) {
      await this.localAuthServer.handleRequest(request, response);
      return;
    }

    const routeMatch = pathname.match(/^\/_walde\/api\/([a-z0-9-]+)$/);

    if (!routeMatch) {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    const routeKey = routeMatch[1];
    const servedTask = this.servedTasks.get(routeKey);

    if (!servedTask) {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    if (method !== 'GET' && method !== 'POST') {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    try {
      const rawBody = method === 'POST' ? await this.readRawBody(request) : undefined;
      const headers = this.normalizeIncomingHeaders(request.headers);
      const proxyResult = await this.invokeSharedHandler(servedTask, {
        method,
        requestPath,
        routeKey,
        rawBody,
        headers,
      });
      this.writeProxyResult(response, proxyResult);
      this.logRequest(requestPath, proxyResult.statusCode);
    } catch (error) {
      // Only task construction or the wrapper itself can throw here — the
      // task runtime maps handler errors onto outcomes, and the HTTP adapter
      // maps outcomes onto envelopes. Construction failures surface as an
      // envelope too.
      const message = error instanceof Error ? error.message : 'Unexpected error';
      this.writeJsonResponse(response, 500, {
        payload: {},
        metadata: { error: message },
      });
      this.logRequest(requestPath, 500);
    }
  }

  private normalizeIncomingHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        normalized[key.toLowerCase()] = value;
      } else if (Array.isArray(value)) {
        normalized[key.toLowerCase()] = value.join(', ');
      }
    }
    return normalized;
  }

  private async invokeSharedHandler(
    servedTask: ServedTask,
    request: {
      method: string;
      requestPath: string;
      routeKey: string;
      rawBody: string | undefined;
      headers: Record<string, string>;
    }
  ): Promise<LambdaProxyResult> {
    // A fresh instance per request, as a cold Lambda start is per invocation.
    // The deploy path is duck-typed: a handler class of the legacy directory
    // may extend nothing, and the runtime reads its members regardless.
    const taskInstance = new servedTask.taskConstructor();
    const handler = createTaskHandler(taskInstance, {
      taskName: servedTask.taskName,
      defaultTaskKind: servedTask.defaultTaskKind,
      userPools: this.localUserPools.map((entry) => entry.definition.poolClass),
      // Local only: the developer reads a failure's own message in the
      // response. A deployed Task answers `Internal error` and a request id.
      exposeErrorDetails: true,
    });
    // API Gateway HTTP API (v2) shape: `body` carries the raw (unparsed)
    // request-body string and `headers` carries lower-cased header names,
    // matching the Lambda runtime.
    const event = {
      body: request.rawBody === '' ? undefined : request.rawBody,
      headers: request.headers,
      rawPath: request.requestPath,
      routeKey: `${request.method} ${API_ROUTE_PREFIX}${request.routeKey}`,
      requestContext: {
        requestId: `local-${randomUUID()}`,
        http: {
          method: request.method,
          path: request.requestPath,
        },
      },
    };
    return (await handler.handle(event)) as LambdaProxyResult;
  }

  private writeProxyResult(response: http.ServerResponse, proxyResult: LambdaProxyResult): void {
    response.statusCode = proxyResult.statusCode;
    for (const [headerName, headerValue] of Object.entries(proxyResult.headers ?? {})) {
      response.setHeader(headerName, headerValue);
    }
    response.end(proxyResult.body);
  }

  private async readRawBody(request: http.IncomingMessage): Promise<string | undefined> {
    const chunks: Uint8Array[] = [];

    await new Promise<void>((resolve, reject) => {
      request.on('data', (chunk: Uint8Array) => {
        chunks.push(chunk);
      });
      request.once('end', () => {
        resolve();
      });
      request.once('error', (error) => {
        reject(error);
      });
    });

    if (chunks.length === 0) {
      return undefined;
    }

    return Buffer.concat(chunks).toString('utf8');
  }

  private writeJsonResponse(
    response: http.ServerResponse,
    statusCode: number,
    body: WaldeDevServerResponse
  ): void {
    response.setHeader('Cache-Control', 'no-store');
    this.writeRawJsonResponse(response, statusCode, body);
  }

  private writeRawJsonResponse(
    response: http.ServerResponse,
    statusCode: number,
    body: unknown
  ): void {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.end(JSON.stringify(body));
  }

  private logRequest(pathname: string, statusCode: number): void {
    console.log(`${pathname} -> ${statusCode}`);
  }
}
