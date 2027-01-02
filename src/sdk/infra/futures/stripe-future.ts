import { Future, Result, err, ok } from '@/std';

import type { StripeConnection, StripeKeysInput, StripeOverview, StripeStage, StripeUseInput } from '@/sdk/domain/entities/stripe-connection';
import { WaldeError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { StripeRepository } from '@/sdk/domain/ports/out/stripe-repository';

import { requireText } from './deploy-history-params';

export interface StripeFutureParams {
  readonly stripeRepo: StripeRepository;
}

/**
 * One call on the Stripe accounts, run by `resolve()`. A refusal resolves to
 * `err(WaldeStripeError)`, a platform without the routes to
 * `err(WaldeConfigurationError)`, and anything else to its `WaldeError`.
 */
export class StripeOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

function refuse(name: string, next: string): never {
  throw new WaldeUsageError(`${name} is a navigation future and cannot be resolved directly. Call ${next}.`);
}

/** The refusal of a missing key names the field alone, never what was given. */
function requireKeys(input: StripeKeysInput): StripeKeysInput {
  return { secretKey: requireText(input?.secretKey, 'secretKey'), publishableKey: requireText(input.publishableKey, 'publishableKey') };
}

/** `stripe().connections()`: navigation to the tenant's Stripe accounts. */
export class StripeConnectionsFuture extends Future<never, never> {
  constructor(private readonly params: StripeFutureParams) {
    super({ parent: undefined as never });
  }

  /** The accounts the tenant connected (`GET /v1/stripe/connections`). */
  list(): StripeOperationFuture<StripeConnection[]> {
    return new StripeOperationFuture(async () => [...(await this.params.stripeRepo.read()).connections]);
  }

  /** Connects the account that two keys belong to; one that is connected already gets these keys (`POST /v1/stripe/connections`). */
  connect(input: StripeKeysInput): StripeOperationFuture<StripeConnection> {
    const keys = requireKeys(input);
    return new StripeOperationFuture(() => this.params.stripeRepo.connect(keys));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('StripeConnectionsFuture', '.list() or .connect(input)');
  }
}

/** `stripe().connection({ id })`: navigation to one account in one mode. */
export class StripeConnectionFuture extends Future<never, never> {
  constructor(private readonly params: StripeFutureParams & { readonly connectionId: string }) {
    super({ parent: undefined as never });
  }

  /** Gives the connection other keys of the same account and mode (`PUT /v1/stripe/connections/{id}/keys`). */
  replaceKeys(input: StripeKeysInput): StripeOperationFuture<StripeConnection> {
    const keys = requireKeys(input);
    return new StripeOperationFuture(() => this.params.stripeRepo.replaceKeys({ connectionId: this.params.connectionId, ...keys }));
  }

  /** Forgets the keys and takes the account from its stages; it stays at Stripe (`DELETE /v1/stripe/connections/{id}`). */
  disconnect(): StripeOperationFuture<void> {
    return new StripeOperationFuture(() => this.params.stripeRepo.disconnect({ connectionId: this.params.connectionId }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('StripeConnectionFuture', '.replaceKeys(input) or .disconnect()');
  }
}

/**
 * `admin.stripe()` (spec issues/2026-12-23-stripe-connector, spec-01): the
 * tenant's own Stripe accounts. Never mediated.
 */
export class StripeFuture extends Future<never, never> {
  constructor(private readonly params: StripeFutureParams) {
    super({ parent: undefined as never });
  }

  /** The accounts with what the platform can do with them (`GET /v1/stripe/connections`). */
  get(): StripeOperationFuture<StripeOverview> {
    return new StripeOperationFuture(() => this.params.stripeRepo.read());
  }

  connections(): StripeConnectionsFuture {
    return new StripeConnectionsFuture(this.params);
  }

  connection(params: { id: string }): StripeConnectionFuture {
    return new StripeConnectionFuture({ ...this.params, connectionId: requireText(params?.id, 'id') });
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('StripeFuture', '.get(), .connections() or .connection({ id })');
  }
}

/** `project({ id }).stripe()`: the Stripe accounts of the project's stages. */
export class ProjectStripeFuture extends Future<never, never> {
  constructor(private readonly params: StripeFutureParams & { readonly projectId: string }) {
    super({ parent: undefined as never });
  }

  /** Every stage with the account it uses (`GET /v1/projects/{id}/stripe`), for every user of the tenant. */
  get(): StripeOperationFuture<StripeStage[]> {
    return new StripeOperationFuture(() => this.params.stripeRepo.listStages({ projectId: this.params.projectId }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('ProjectStripeFuture', '.get()');
  }
}

/** `project({ id }).stage({ name }).stripe()`: which account one stage uses. */
export class StageStripeFuture extends Future<never, never> {
  constructor(private readonly params: StripeFutureParams & { readonly projectId: string; readonly stageName: string }) {
    super({ parent: undefined as never });
  }

  /** Gives the stage an account in place of the one it has. `live` says whether real cards are meant. Answers the stage. */
  use(input: StripeUseInput): StripeOperationFuture<StripeStage> {
    const connectionId = requireText(input?.connectionId, 'connectionId');
    if (typeof input.live !== 'boolean') throw new WaldeValidationError('live must be true or false.', { live: input.live });
    const { projectId, stageName: stage } = this.params;
    return new StripeOperationFuture(() => this.params.stripeRepo.use({ projectId, stage, connectionId, live: input.live }));
  }

  /** Takes the account from the stage; it stays connected. */
  release(): StripeOperationFuture<void> {
    const { projectId, stageName: stage } = this.params;
    return new StripeOperationFuture(() => this.params.stripeRepo.release({ projectId, stage }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('StageStripeFuture', '.use(input) or .release()');
  }
}
