import { Future, Result } from '@/std';
import type { EnvironmentEntryKind } from '@/sdk/domain/entities/environment';
import type {
  SiteEnvironment,
  SiteEnvironmentSecret,
  SiteEnvironmentVariable,
} from '@/sdk/domain/entities/site-environment';
import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import { DeleteSiteEnvironmentValue } from '@/sdk/domain/interactors/site-environment/delete-site-environment-value';
import { GetSiteEnvironment } from '@/sdk/domain/interactors/site-environment/get-site-environment';
import {
  GetSiteEnvironmentSecret,
  GetSiteEnvironmentVariable,
} from '@/sdk/domain/interactors/site-environment/get-site-environment-entry';
import { PropagateSiteEnvironment } from '@/sdk/domain/interactors/site-environment/propagate-site-environment';
import { RotateSiteSecretKey } from '@/sdk/domain/interactors/site-environment/rotate-site-secret-key';
import { SetSiteEnvironmentValue } from '@/sdk/domain/interactors/site-environment/set-site-environment-value';
import { WaitSiteEnvironmentReady } from '@/sdk/domain/interactors/site-environment/wait-site-environment-ready';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';

export interface SiteEnvironmentFutureParams {
  readonly siteEnvironmentRepo: SiteEnvironmentRepository;
  readonly siteId: string;
}

export class GetSiteEnvironmentFuture extends Future<SiteEnvironment, never> {
  constructor(private readonly params: SiteEnvironmentFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironment, string>> {
    return await new GetSiteEnvironment(this.params.siteEnvironmentRepo).execute(this.params.siteId);
  }
}

export class PropagateSiteEnvironmentFuture extends Future<SiteEnvironment, never> {
  constructor(private readonly params: SiteEnvironmentFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironment, string>> {
    return await new PropagateSiteEnvironment(this.params.siteEnvironmentRepo).execute(this.params.siteId);
  }
}

export class RotateSiteSecretKeyFuture extends Future<SiteEnvironment, never> {
  constructor(private readonly params: SiteEnvironmentFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironment, string>> {
    return await new RotateSiteSecretKey(this.params.siteEnvironmentRepo).execute(this.params.siteId);
  }
}

export class ReadySiteEnvironmentFuture extends Future<SiteEnvironment, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & {
      readonly timeoutMs: number;
      readonly pollIntervalMs?: number;
    },
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironment, string>> {
    return await new WaitSiteEnvironmentReady(this.params.siteEnvironmentRepo).execute({
      siteId: this.params.siteId,
      timeoutMs: this.params.timeoutMs,
      pollIntervalMs: this.params.pollIntervalMs,
    });
  }
}

export class GetSiteEnvironmentVariableFuture extends Future<SiteEnvironmentVariable, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & { readonly name: string },
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironmentVariable, string>> {
    return await new GetSiteEnvironmentVariable(this.params.siteEnvironmentRepo).execute({
      siteId: this.params.siteId,
      name: this.params.name,
    });
  }
}

export class GetSiteEnvironmentSecretFuture extends Future<SiteEnvironmentSecret, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & { readonly name: string },
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironmentSecret, string>> {
    return await new GetSiteEnvironmentSecret(this.params.siteEnvironmentRepo).execute({
      siteId: this.params.siteId,
      name: this.params.name,
    });
  }
}

export class SetSiteEnvironmentValueFuture extends Future<SiteEnvironment, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & {
      readonly kind: EnvironmentEntryKind;
      readonly name: string;
      readonly value: string;
    },
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironment, string>> {
    return await new SetSiteEnvironmentValue(this.params.siteEnvironmentRepo).execute({
      siteId: this.params.siteId,
      kind: this.params.kind,
      name: this.params.name,
      value: this.params.value,
    });
  }
}

export class DeleteSiteEnvironmentValueFuture extends Future<SiteEnvironment, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & {
      readonly kind: EnvironmentEntryKind;
      readonly name: string;
    },
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteEnvironment, string>> {
    return await new DeleteSiteEnvironmentValue(this.params.siteEnvironmentRepo).execute({
      siteId: this.params.siteId,
      kind: this.params.kind,
      name: this.params.name,
    });
  }
}

export class SiteEnvironmentVariableFuture extends Future<never, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & { readonly name: string },
  ) {
    super({ parent: undefined as never });
  }

  get(): GetSiteEnvironmentVariableFuture {
    return new GetSiteEnvironmentVariableFuture(this.params);
  }

  set(input: { readonly value: string }): SetSiteEnvironmentValueFuture {
    return new SetSiteEnvironmentValueFuture({
      ...this.params,
      kind: 'variable',
      value: input.value,
    });
  }

  delete(): DeleteSiteEnvironmentValueFuture {
    return new DeleteSiteEnvironmentValueFuture({
      ...this.params,
      kind: 'variable',
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError(
      'SiteEnvironmentVariableFuture is a navigation future and cannot be resolved directly. Call .get(), .set({ value }), or .delete().',
    );
  }
}

export class SiteEnvironmentSecretFuture extends Future<never, never> {
  constructor(
    private readonly params: SiteEnvironmentFutureParams & { readonly name: string },
  ) {
    super({ parent: undefined as never });
  }

  get(): GetSiteEnvironmentSecretFuture {
    return new GetSiteEnvironmentSecretFuture(this.params);
  }

  set(input: { readonly value: string }): SetSiteEnvironmentValueFuture {
    return new SetSiteEnvironmentValueFuture({
      ...this.params,
      kind: 'secret',
      value: input.value,
    });
  }

  delete(): DeleteSiteEnvironmentValueFuture {
    return new DeleteSiteEnvironmentValueFuture({
      ...this.params,
      kind: 'secret',
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError(
      'SiteEnvironmentSecretFuture is a navigation future and cannot be resolved directly. Call .get(), .set({ value }), or .delete().',
    );
  }
}

export class SiteEnvironmentFuture extends Future<never, never> {
  constructor(private readonly params: SiteEnvironmentFutureParams) {
    super({ parent: undefined as never });
  }

  get(): GetSiteEnvironmentFuture {
    return new GetSiteEnvironmentFuture(this.params);
  }

  variable(name: string): SiteEnvironmentVariableFuture {
    if (typeof name !== 'string' || name.length === 0) {
      throw new WaldeConfigurationError('Variable name is required.');
    }
    return new SiteEnvironmentVariableFuture({
      ...this.params,
      name,
    });
  }

  secret(name: string): SiteEnvironmentSecretFuture {
    if (typeof name !== 'string' || name.length === 0) {
      throw new WaldeConfigurationError('Secret name is required.');
    }
    return new SiteEnvironmentSecretFuture({
      ...this.params,
      name,
    });
  }

  propagate(): PropagateSiteEnvironmentFuture {
    return new PropagateSiteEnvironmentFuture(this.params);
  }

  ready(input: { readonly timeoutMs: number; readonly pollIntervalMs?: number }): ReadySiteEnvironmentFuture {
    if (typeof input?.timeoutMs !== 'number' || !Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) {
      throw new WaldeConfigurationError('timeoutMs must be a positive number.');
    }
    return new ReadySiteEnvironmentFuture({
      ...this.params,
      timeoutMs: input.timeoutMs,
      pollIntervalMs: input.pollIntervalMs,
    });
  }

  rotateKey(): RotateSiteSecretKeyFuture {
    return new RotateSiteSecretKeyFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError(
      'SiteEnvironmentFuture is a navigation future and cannot be resolved directly. Call .get(), .variable(name), .secret(name), .propagate(), .ready({ timeoutMs }), or .rotateKey().',
    );
  }
}
