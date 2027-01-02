import { Future, Result, err, ok } from '@/std';

import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import type { WhatsAppConnectInput, WhatsAppNumber, WhatsAppSignup, WhatsAppStage, WhatsAppTemplateReview, WhatsAppUseInput } from '@/sdk/domain/entities/whatsapp';
import { WaldeError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { WhatsAppRepository } from '@/sdk/domain/ports/out/whatsapp-repository';

import { requireText } from './deploy-history-params';

export interface WhatsAppFutureParams {
  readonly whatsappRepo: WhatsAppRepository;
}

/**
 * One call on the WhatsApp numbers, run by `resolve()`. A refusal resolves to
 * `err(WaldeWhatsAppError)`, a platform without the routes to
 * `err(WaldeConfigurationError)`, and anything else to its `WaldeError`.
 */
export class WhatsAppOperationFuture<T> extends Future<T, never> {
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

/** `whatsapp().numbers()`: navigation to the tenant's numbers. */
export class WhatsAppNumbersFuture extends Future<never, never> {
  constructor(private readonly params: WhatsAppFutureParams) {
    super({ parent: undefined as never });
  }

  /** The numbers the tenant connected, as Meta reports them now (`GET /v1/whatsapp/numbers`). */
  list(): WhatsAppOperationFuture<WhatsAppNumber[]> {
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.listNumbers());
  }

  /** Connects the number Meta's signup window answered, or reconnects one the tenant holds (`POST /v1/whatsapp/numbers`). */
  connect(input: WhatsAppConnectInput): WhatsAppOperationFuture<WhatsAppNumber> {
    const signup = {
      code: requireText(input?.code, 'code'),
      messagingAccountId: requireText(input.messagingAccountId, 'messagingAccountId'),
      phoneNumberId: requireText(input.phoneNumberId, 'phoneNumberId'),
    };
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.connect(signup));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('WhatsAppNumbersFuture', '.list() or .connect(input)');
  }
}

/** `whatsapp().number({ id })`: navigation to one number. */
export class WhatsAppNumberFuture extends Future<never, never> {
  constructor(private readonly params: WhatsAppFutureParams & { readonly numberId: string }) {
    super({ parent: undefined as never });
  }

  /** Registers the number with the PIN it has at Meta, or with `''` when its owner turned the PIN off there. */
  register({ pin }: { pin: string }): WhatsAppOperationFuture<WhatsAppNumber> {
    if (typeof pin !== 'string') throw new WaldeValidationError('pin must be a string; pass "" when the number has none.', {});
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.register({ numberId: this.params.numberId, pin }));
  }

  /** The PIN of Meta's two-step verification, which the owner needs to move the number elsewhere. */
  pin(): WhatsAppOperationFuture<string> {
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.getPin({ numberId: this.params.numberId }));
  }

  /** Ends Walde's use of the number; it stays at Meta (`DELETE /v1/whatsapp/numbers/{id}`). */
  disconnect(): WhatsAppOperationFuture<void> {
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.disconnect({ numberId: this.params.numberId }));
  }

  /** The templates that the code of the number's stage defines. */
  templates(): WhatsAppNumberTemplatesFuture {
    return new WhatsAppNumberTemplatesFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('WhatsAppNumberFuture', '.register({ pin }), .pin(), .templates().list() or .disconnect()');
  }
}

/** `whatsapp().number({ id }).templates()`: navigation to the templates of the number's stage. */
export class WhatsAppNumberTemplatesFuture extends Future<never, never> {
  constructor(private readonly params: WhatsAppFutureParams & { readonly numberId: string }) {
    super({ parent: undefined as never });
  }

  /** Every text with what Meta said about it in the number's account, for every user of the tenant (`GET /v1/whatsapp/numbers/{id}/templates`). Empty for a number without a stage. */
  list(): WhatsAppOperationFuture<WhatsAppTemplateReview[]> {
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.listTemplates({ numberId: this.params.numberId }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('WhatsAppNumberTemplatesFuture', '.list()');
  }
}

/**
 * `admin.whatsapp()` (spec issues/2026-12-23-whatsapp-connector, spec-01):
 * the tenant's own WhatsApp numbers. Never mediated.
 */
export class WhatsAppFuture extends Future<never, never> {
  constructor(private readonly params: WhatsAppFutureParams) {
    super({ parent: undefined as never });
  }

  /** What Meta's signup window needs, and the price of a message (`GET /v1/whatsapp/signup`). */
  signup(): WhatsAppOperationFuture<WhatsAppSignup> {
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.getSignup());
  }

  numbers(): WhatsAppNumbersFuture {
    return new WhatsAppNumbersFuture(this.params);
  }

  number(params: { id: string }): WhatsAppNumberFuture {
    return new WhatsAppNumberFuture({ ...this.params, numberId: requireText(params?.id, 'id') });
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('WhatsAppFuture', '.signup(), .numbers() or .number({ id })');
  }
}

/** `project({ id }).whatsapp()`: the numbers of the project's stages. */
export class ProjectWhatsAppFuture extends Future<never, never> {
  constructor(private readonly params: WhatsAppFutureParams & { readonly projectId: string }) {
    super({ parent: undefined as never });
  }

  /** Every stage with the numbers it uses (`GET /v1/projects/{id}/whatsapp`), for every user of the tenant. */
  get(): WhatsAppOperationFuture<WhatsAppStage[]> {
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.listStages({ projectId: this.params.projectId }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('ProjectWhatsAppFuture', '.get()');
  }
}

/** `project({ id }).stage({ name }).whatsapp()`: which numbers one stage uses. */
export class StageWhatsAppFuture extends Future<never, never> {
  constructor(private readonly params: WhatsAppFutureParams & { readonly projectId: string; readonly stageName: string }) {
    super({ parent: undefined as never });
  }

  /** Gives the stage a number under an identifier; a number it already has gets the new identifier. Answers the stage. */
  use(input: WhatsAppUseInput): WhatsAppOperationFuture<WhatsAppStage> {
    const numberId = requireText(input?.numberId, 'numberId');
    const identifier = requireIdentifier(input.identifier);
    if (typeof input.move !== 'boolean') throw new WaldeValidationError('move must be true or false.', { move: input.move });
    const { projectId, stageName: stage } = this.params;
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.use({ projectId, stage, numberId, identifier, move: input.move }));
  }

  /** Takes the number with this identifier from the stage; it stays connected. */
  release(input: { identifier: string }): WhatsAppOperationFuture<void> {
    const identifier = requireIdentifier(input?.identifier);
    const { projectId, stageName: stage } = this.params;
    return new WhatsAppOperationFuture(() => this.params.whatsappRepo.release({ projectId, stage, identifier }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('StageWhatsAppFuture', '.use(input) or .release({ identifier })');
  }
}

function requireIdentifier(value: unknown): string {
  const identifier = requireText(value, 'identifier');
  if (!RESOURCE_NAME_PATTERN.test(identifier)) {
    throw new WaldeValidationError('identifier must have 1 to 60 lowercase letters, digits, and inner hyphens.', { identifier });
  }
  return identifier;
}
