import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import {
  type CloudApiAuthRule,
  readApiAuth,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import { rawRequestRefusal } from '@/sdk/domain/entities/raw-request';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { AuthenticateApiCaller } from '@/sdk/domain/interactors/auth/authenticate-api-caller';
import { authorizeApiCaller } from '@/sdk/domain/interactors/auth/authorize-api-caller';
import type {
  ITaskCallerGate,
  TaskCallerAdmission,
  TaskCallerGateInput,
} from '@/sdk/domain/ports/out/task-caller-gate';
import { NodeJwtVerifier } from '@/sdk/infra/adapters/auth/node-jwt-verifier';
import {
  getDefaultApiCallerContext,
  getDefaultWaldeAuthSources,
} from '@/sdk/make-walde-cloud';

export const UNAUTHORIZED_MESSAGE = 'Unauthorized: a valid session is required to call this API.';
export const FORBIDDEN_MESSAGE = 'Forbidden: the signed-in user is not allowed to call this API.';

const HTTP_API_TRIGGER_KIND = 'http-api';

interface ResolvedAuthSetup {
  readonly rule: CloudApiAuthRule;
  readonly poolsByName: ReadonlyMap<string, UserPoolDefinition>;
}

function readAuthorizationHeader(rawEvent: unknown): string | undefined {
  if (typeof rawEvent !== 'object' || rawEvent === null) {
    return undefined;
  }
  const headers = (rawEvent as { headers?: unknown }).headers;
  if (typeof headers !== 'object' || headers === null) {
    return undefined;
  }
  const record = headers as Record<string, unknown>;
  if (typeof record['authorization'] === 'string') {
    return record['authorization'];
  }
  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase() === 'authorization' && typeof value === 'string') {
      return value;
    }
  }
  return undefined;
}

function refused(
  outcome: Extract<TaskCallerAdmission, { kind: 'refused' }>['outcome'],
  logFields: Record<string, unknown>,
): TaskCallerAdmission {
  return Object.freeze({ kind: 'refused' as const, outcome, logFields: Object.freeze(logFields) });
}

/**
 * The production caller gate of a Cloud API. For an HTTP call it reads the
 * API's `auth` against the project's user pools once per cold start,
 * verifies the bearer token (signature, issuer, audience, expiry) against
 * the pool's keys, checks the rule's groups and users, and runs the handler
 * inside the ambient caller context `this.user()` reads. A refusal is a
 * fixed 401 or 403 message that never names the reason, which is logged.
 */
export class ApiCallerGate implements ITaskCallerGate {
  private readonly jwtVerifier = new NodeJwtVerifier();
  private readonly userMapper = new IdTokenUserMapper();
  private readonly poolReader = new UserPoolDefinitionReader();
  private resolvedAuth: ResolvedAuthSetup | null = null;

  constructor(private readonly userPools: readonly WaldeUserPoolClass[]) {}

  async admit(input: TaskCallerGateInput): Promise<TaskCallerAdmission> {
    if (input.triggerKind !== HTTP_API_TRIGGER_KIND) {
      return Object.freeze({
        kind: 'admitted' as const,
        logFields: Object.freeze({}),
        run: <T>(work: () => Promise<T>): Promise<T> => work(),
      });
    }

    let authSetup: ResolvedAuthSetup;
    try {
      authSetup = this.resolveAuthSetup(input);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      const configurationError = failure instanceof WaldeConfigurationError
        ? failure
        : new WaldeConfigurationError(failure.message, { task: input.taskName });
      return refused(
        { kind: 'misconfigured', reason: 'invalid-auth', message: failure.message, error: configurationError },
        { authOutcome: 'error:configuration' },
      );
    }

    const authSources = getDefaultWaldeAuthSources();
    const authenticator = new AuthenticateApiCaller(
      authSources.configSource,
      authSources.keySource,
      this.jwtVerifier,
      this.userMapper,
      () => Math.floor(Date.now() / 1000),
    );

    let authResult;
    try {
      authResult = await authenticator.execute({
        rule: authSetup.rule,
        authorizationHeader: readAuthorizationHeader(input.rawEvent),
        poolsByName: authSetup.poolsByName,
        apiClassName: taskClassName(input),
      });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      return refused(
        { kind: 'failed', error: failure, message: failure.message, durationMs: 0 },
        { authOutcome: 'error:authentication' },
      );
    }

    if (authResult.outcome === 'unauthenticated') {
      return refused(
        { kind: 'unauthenticated', message: UNAUTHORIZED_MESSAGE },
        { authOutcome: authResult.authOutcome },
      );
    }

    const callerId = authResult.outcome === 'authenticated' ? authResult.user.id : undefined;
    const logFields: Record<string, unknown> = {
      authOutcome: authResult.authOutcome,
      ...(callerId !== undefined ? { callerId } : {}),
    };

    if (authResult.outcome === 'authenticated' && authSetup.rule.mode === 'required') {
      const authz = authorizeApiCaller({ rule: authSetup.rule, user: authResult.user });
      if (!authz.allowed) {
        return refused(
          { kind: 'forbidden', message: FORBIDDEN_MESSAGE },
          { authOutcome: authz.reason, ...(callerId !== undefined ? { callerId } : {}) },
        );
      }
    }

    const callerState = authResult.callerState;
    return Object.freeze({
      kind: 'admitted' as const,
      logFields: Object.freeze(logFields),
      run: <T>(work: () => Promise<T>): Promise<T> => getDefaultApiCallerContext().run(callerState, work),
    });
  }

  private resolveAuthSetup(input: TaskCallerGateInput): ResolvedAuthSetup {
    if (this.resolvedAuth !== null) {
      return this.resolvedAuth;
    }
    const definitions = this.userPools.map((poolClass) => this.poolReader.fromClass(poolClass));
    const rule = readApiAuth({
      apiInstance: input.task,
      pools: definitions,
      filePath: input.taskName,
    });
    // The push refuses this declaration; a CLI older than the raw request does not know it.
    const refusal = rawRequestRefusal({ instance: input.task, kind: 'api', auth: rule, file: input.taskName });
    if (refusal !== null) {
      throw new WaldeConfigurationError(refusal, { task: input.taskName });
    }
    const poolsByName = new Map<string, UserPoolDefinition>();
    for (const definition of definitions) {
      poolsByName.set(definition.name, definition);
    }
    this.resolvedAuth = { rule, poolsByName };
    return this.resolvedAuth;
  }
}

/** The class name of the Task instance, as user-facing messages name it; the deployed task name when it has none. */
function taskClassName(input: TaskCallerGateInput): string {
  const task = input.task;
  if (typeof task === 'object' && task !== null) {
    const name = (task as { constructor?: { name?: unknown } }).constructor?.name;
    if (typeof name === 'string' && name.length > 0 && name !== 'Object') {
      return name;
    }
  }
  return input.taskName;
}
