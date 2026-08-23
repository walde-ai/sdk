import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { FieldDefinition, FormatDefinition } from '@/sdk/domain/entities/format-definition';
import { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

export class FormatsListFuture extends Future<FormatDefinition[], WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      formatsRepo: FormatRepository;
      projectId: string;
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<FormatDefinition[], string>> {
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
      params: { name: string; fields: FieldDefinition[] };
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
      params: { formatId: string; name: string; fields: FieldDefinition[] };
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
 * `fields` a non-empty array whose entries each carry the four attributes
 * with non-empty `name` and `type` (description may be empty; defaultValue is
 * checked for presence, not type-specific validity). Every semantic rule
 * stays server-side and surfaces as a user error from the 400 response.
 */
function assertFieldsPayload(name: string, fields: FieldDefinition[]): void {
  if (!name || name.trim() === '') {
    throw new WaldeConfigurationError('name is required and must be non-empty');
  }
  if (!Array.isArray(fields) || fields.length === 0) {
    throw new WaldeConfigurationError('fields is required and must be a non-empty array');
  }
  for (const field of fields) {
    if (!field.name || field.name.trim() === '') {
      throw new WaldeConfigurationError('each field must carry a non-empty name');
    }
    if (typeof field.description !== 'string') {
      throw new WaldeConfigurationError('each field must carry a description string, which may be empty');
    }
    if (!field.type || field.type.trim() === '') {
      throw new WaldeConfigurationError('each field must carry a non-empty type');
    }
    if (field.defaultValue === undefined) {
      throw new WaldeConfigurationError('each field must carry a defaultValue');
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

  constructor({
    parent,
    formatsRepo,
    projectId,
  }: {
    parent: WaldeAdmin;
    formatsRepo: FormatRepository;
    projectId: string;
  }) {
    super({ parent });
    this.formatsRepo = formatsRepo;
    this.projectId = projectId;
  }

  list(): FormatsListFuture {
    return new FormatsListFuture({
      parent: this.parent,
      formatsRepo: this.formatsRepo,
      projectId: this.projectId,
    });
  }

  create(params: { name: string; fields: FieldDefinition[] }): FormatsCreateFuture {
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

  edit(params: { formatId: string; name: string; fields: FieldDefinition[] }): FormatsEditFuture {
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
