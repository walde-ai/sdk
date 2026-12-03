import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { FieldDefinitionInput, FormatDefinition } from '@/sdk/domain/entities/format-definition';
import { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';

export class FormatsListFuture extends Future<FormatDefinition[], WaldeAdmin> implements MediableFuture {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      formatsRepo: FormatRepository;
      projectId: string;
      mediator?: FutureMediator;
    }
  ) {
    super({ parent: input.parent });
  }

  dehydrate(): CommandDescriptor {
    return { op: 'formats.list', params: { projectId: this.input.projectId } };
  }

  async resolve(): Promise<Result<FormatDefinition[], string>> {
    const mediated = await consultMediator(this.input.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<FormatDefinition[]>(mediated);
    }
    try {
      return ok(await this.input.formatsRepo.list(this.input.projectId));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class FormatsCreateFuture extends Future<FormatDefinition, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      formatsRepo: FormatRepository;
      projectId: string;
      params: { name: string; fields: FieldDefinitionInput[] };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<FormatDefinition, string>> {
    try {
      return ok(await this.input.formatsRepo.create(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class FormatsGetFuture extends Future<FormatDefinition, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      formatsRepo: FormatRepository;
      projectId: string;
      params: { formatId: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<FormatDefinition, string>> {
    try {
      return ok(await this.input.formatsRepo.get(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class FormatsEditFuture extends Future<FormatDefinition, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      formatsRepo: FormatRepository;
      projectId: string;
      params: { formatId: string; name: string; fields: FieldDefinitionInput[] };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<FormatDefinition, string>> {
    try {
      return ok(await this.input.formatsRepo.edit(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class FormatsDeleteFuture extends Future<void, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      formatsRepo: FormatRepository;
      projectId: string;
      params: { formatId: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      return ok(await this.input.formatsRepo.delete(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * Structural seam checks shared by create and edit: `name` non-empty and
 * `fields` a non-empty array whose entries each carry the authored
 * attributes with non-empty `friendlyName` and `type` (description may be
 * omitted or empty; defaultValue is checked for presence, not type-specific
 * validity). A reference field must carry a non-empty `referenceFormatId`
 * string and a select field a non-empty `options` array of strings — both
 * refused eagerly, like a missing `friendlyName`. Every semantic rule —
 * including identifier derivation from the label, the target's project, the
 * option bounds, and default membership — stays server-side and surfaces as
 * a user error from the 400 response.
 */
function assertFieldsPayload(name: string, fields: FieldDefinitionInput[]): void {
  if (!name || name.trim() === '') {
    throw new WaldeConfigurationError('name is required and must be non-empty');
  }
  if (!Array.isArray(fields) || fields.length === 0) {
    throw new WaldeConfigurationError('fields is required and must be a non-empty array');
  }
  for (const field of fields) {
    if (!field.friendlyName || field.friendlyName.trim() === '') {
      throw new WaldeConfigurationError('each field must carry a non-empty friendlyName');
    }
    if (field.description !== undefined && typeof field.description !== 'string') {
      throw new WaldeConfigurationError('each field description must be a string when provided, which may be empty');
    }
    if (!field.type || field.type.trim() === '') {
      throw new WaldeConfigurationError('each field must carry a non-empty type');
    }
    if (field.defaultValue === undefined) {
      throw new WaldeConfigurationError('each field must carry a defaultValue');
    }
    if (field.type === 'reference' || field.type === 'referenceList') {
      if (typeof field.referenceFormatId !== 'string' || field.referenceFormatId.trim() === '') {
        throw new WaldeConfigurationError(`a ${field.type} field must carry a non-empty referenceFormatId naming its target format`);
      }
    }
    if (field.type === 'select') {
      if (!Array.isArray(field.options) || field.options.length === 0 || field.options.some((option) => typeof option !== 'string')) {
        throw new WaldeConfigurationError('a select field must carry a non-empty options array of strings');
      }
    }
  }
}

/**
 * The project-scoped formats resource obtained through
 * `admin.formats({ projectId })`. Plural because it is obtained per project,
 * not per format; each operation returns its own future.
 */
export class FormatsFuture extends Future<never, WaldeAdmin> {
  private readonly formatsRepo: FormatRepository;
  private readonly projectId: string;
  private readonly mediator?: FutureMediator;

  constructor({
    parent,
    formatsRepo,
    projectId,
    mediator,
  }: {
    parent: WaldeAdmin;
    formatsRepo: FormatRepository;
    projectId: string;
    mediator?: FutureMediator;
  }) {
    super({ parent });
    this.formatsRepo = formatsRepo;
    this.projectId = projectId;
    this.mediator = mediator;
  }

  list(): FormatsListFuture {
    return new FormatsListFuture({
      parent: this.parent,
      formatsRepo: this.formatsRepo,
      projectId: this.projectId,
      mediator: this.mediator,
    });
  }

  create(params: { name: string; fields: FieldDefinitionInput[] }): FormatsCreateFuture {
    assertFieldsPayload(params.name, params.fields);
    return new FormatsCreateFuture({
      parent: this.parent,
      formatsRepo: this.formatsRepo,
      projectId: this.projectId,
      params,
    });
  }

  get(params: { formatId: string }): FormatsGetFuture {
    if (!params.formatId || params.formatId.trim() === '') {
      throw new WaldeConfigurationError('formatId is required and must be non-empty');
    }
    return new FormatsGetFuture({
      parent: this.parent,
      formatsRepo: this.formatsRepo,
      projectId: this.projectId,
      params,
    });
  }

  edit(params: { formatId: string; name: string; fields: FieldDefinitionInput[] }): FormatsEditFuture {
    if (!params.formatId || params.formatId.trim() === '') {
      throw new WaldeConfigurationError('formatId is required and must be non-empty');
    }
    assertFieldsPayload(params.name, params.fields);
    return new FormatsEditFuture({
      parent: this.parent,
      formatsRepo: this.formatsRepo,
      projectId: this.projectId,
      params,
    });
  }

  delete(params: { formatId: string }): FormatsDeleteFuture {
    if (!params.formatId || params.formatId.trim() === '') {
      throw new WaldeConfigurationError('formatId is required and must be non-empty');
    }
    return new FormatsDeleteFuture({
      parent: this.parent,
      formatsRepo: this.formatsRepo,
      projectId: this.projectId,
      params,
    });
  }

  async resolve(): Promise<Result<never, string>> {
    return err('FormatsFuture is not directly resolvable; call a specific operation such as list(), create(), or get()');
  }
}
