import { describe, it, expect, vi } from 'vitest';

import { FormatsFuture } from '../formats-future';
import type { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/**
 * The structural seam checks of `formats().create` / `edit` (spec
 * issues/2026-12-01-reference-fields): a reference field without a
 * non-empty `referenceFormatId` string, or a `select` field without a
 * non-empty `options` array of strings, is refused eagerly with a
 * `WaldeConfigurationError` before any request; every semantic rule (target
 * project, option bounds, default membership) is the server's and arrives as
 * the `400` message.
 */
function makeFormatsFuture() {
  const repo = {
    list: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
    create: vi.fn(async (_projectId: string, params: { name: string; fields: unknown[] }) => ({ id: 'fmt-1', projectId: _projectId, name: params.name, fields: params.fields, createdAt: 't', updatedAt: 't' })),
    edit: vi.fn(async (_projectId: string, params: { formatId: string; name: string; fields: unknown[] }) => ({ id: params.formatId, projectId: _projectId, name: params.name, fields: params.fields, createdAt: 't', updatedAt: 't' })),
  };
  const parent = { getConfig: () => ({}) } as never;
  const formats = new FormatsFuture({ parent, formatsRepo: repo as unknown as FormatRepository, projectId: 'proj-1' });
  return { formats, repo };
}

const SCALAR_FIELD = { friendlyName: 'Title', type: 'string' as const, defaultValue: '' };

describe('FormatsFuture payload checks — reference fields', () => {
  it('passes a reference and a referenceList field naming their target through untouched', async () => {
    const { formats, repo } = makeFormatsFuture();
    const fields = [
      SCALAR_FIELD,
      { friendlyName: 'Brand', type: 'reference' as const, defaultValue: '', referenceFormatId: 'fmt-brand' },
      { friendlyName: 'Tags', type: 'referenceList' as const, defaultValue: [], referenceFormatId: 'fmt-tag' },
    ];

    const result = await formats.create({ name: 'Catalogo', fields }).resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.create).toHaveBeenCalledWith('proj-1', { name: 'Catalogo', fields });
  });

  it('refuses a reference field without a referenceFormatId eagerly, before any request', () => {
    const { formats, repo } = makeFormatsFuture();

    expect(() => formats.create({ name: 'Catalogo', fields: [{ friendlyName: 'Brand', type: 'reference', defaultValue: '' }] }))
      .toThrow(WaldeConfigurationError);
    expect(() => formats.create({ name: 'Catalogo', fields: [{ friendlyName: 'Brand', type: 'referenceList', defaultValue: [], referenceFormatId: '   ' }] }))
      .toThrow(/referenceFormatId/);
    expect(() => formats.create({ name: 'Catalogo', fields: [{ friendlyName: 'Brand', type: 'reference', defaultValue: '', referenceFormatId: 42 as unknown as string }] }))
      .toThrow(/referenceFormatId/);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('applies the same check on edit', () => {
    const { formats, repo } = makeFormatsFuture();

    expect(() => formats.edit({ formatId: 'fmt-1', name: 'Catalogo', fields: [{ friendlyName: 'Brand', type: 'reference', defaultValue: '' }] }))
      .toThrow(WaldeConfigurationError);
    expect(repo.edit).not.toHaveBeenCalled();
  });

  it('leaves the target project membership to the server', async () => {
    const { formats, repo } = makeFormatsFuture();
    repo.create.mockResolvedValueOnce(Promise.reject(new Error("Field 'Brand' references format 'fmt-elsewhere', which is not a format of project 'proj-1'")) as never);

    const result = await formats.create({ name: 'Catalogo', fields: [{ friendlyName: 'Brand', type: 'reference', defaultValue: '', referenceFormatId: 'fmt-elsewhere' }] }).resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toContain('fmt-elsewhere');
    }
  });
});

describe('FormatsFuture payload checks — select fields', () => {
  it('passes a select field with its options and default through untouched', async () => {
    const { formats, repo } = makeFormatsFuture();
    const fields = [{ friendlyName: 'Region', type: 'select' as const, defaultValue: 'Umbria', options: ['Lazio', 'Umbria'] }];

    const result = await formats.create({ name: 'Brand', fields }).resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.create).toHaveBeenCalledWith('proj-1', { name: 'Brand', fields });
  });

  it('refuses a select field without a non-empty options array of strings eagerly', () => {
    const { formats, repo } = makeFormatsFuture();
    const select = (options: unknown) => ({ friendlyName: 'Region', type: 'select' as const, defaultValue: '', options: options as string[] });

    expect(() => formats.create({ name: 'Brand', fields: [{ friendlyName: 'Region', type: 'select', defaultValue: '' }] })).toThrow(/options/);
    expect(() => formats.create({ name: 'Brand', fields: [select([])] })).toThrow(WaldeConfigurationError);
    expect(() => formats.create({ name: 'Brand', fields: [select('Lazio')] })).toThrow(/options/);
    expect(() => formats.create({ name: 'Brand', fields: [select(['Lazio', 42])] })).toThrow(/options/);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('leaves the option bounds, uniqueness, and default membership to the server', async () => {
    const { formats, repo } = makeFormatsFuture();
    repo.create.mockResolvedValueOnce(Promise.reject(new Error("Field 'Region' declares the option 'Lazio' more than once; options must be unique")) as never);

    const result = await formats.create({
      name: 'Brand',
      fields: [{ friendlyName: 'Region', type: 'select', defaultValue: 'Toscana', options: ['Lazio', 'Lazio'] }],
    }).resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toContain('unique');
    }
  });

  it('still accepts the array default of a referenceList as a present defaultValue', async () => {
    const { formats, repo } = makeFormatsFuture();
    const fields = [{ friendlyName: 'Tags', type: 'referenceList' as const, defaultValue: [], referenceFormatId: 'fmt-tag' }];

    const result = await formats.create({ name: 'Catalogo', fields }).resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.create).toHaveBeenCalledWith('proj-1', { name: 'Catalogo', fields });
  });
});
