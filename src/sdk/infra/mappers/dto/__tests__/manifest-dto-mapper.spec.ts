import { describe, it, expect } from 'vitest';

import { ManifestDtoMapper } from '../manifest-dto-mapper';
import { Manifest } from '@/sdk/domain/entities';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';

/**
 * A frozen model of the manifest reader every deployed frontend carries: the
 * `ManifestDtoMapper` of `@walde.ai/sdk` 0.3.2 (the last version published to
 * npm), reproduced from its source. It accepts the v1 stamp alone and reads
 * only `id`, `name`, `key`, `format`, and `locales` from an entry.
 *
 * The content manifest is a public read document consumed by frontends that
 * bundle the SDK at build time, so whatever the platform writes must stay
 * readable by THIS reader — the 2026-12-02 gamma incident stamped the rebuilt
 * manifest `2026-12-01` and bonanno-rappresentanze.it lost its brands, agents,
 * and catalogues.
 */
class PublishedSdk0_3_2ManifestReader {
  toDomain(contract: { apiVersion: unknown; contents: unknown }): { contents: Array<{ id: string; name: string; key: string; format: string; locales: string[] }> } {
    switch (contract.apiVersion) {
      case '2025-11-15':
        return this.v1ToDomain(contract as { contents: Array<Record<string, unknown>> });
      default:
        throw new WaldeUnexpectedError(`Unsupported manifest API version: ${contract.apiVersion}`, new Error('Unsupported API version'));
    }
  }

  private v1ToDomain(contract: { contents: Array<Record<string, unknown>> }): { contents: Array<{ id: string; name: string; key: string; format: string; locales: string[] }> } {
    return {
      contents: contract.contents.map(entry => ({
        id: entry.id as string,
        name: entry.name as string,
        key: entry.key as string,
        format: entry.format as string,
        locales: entry.locales as string[],
      })),
    };
  }
}

/**
 * The manifest reads (spec issues/2026-12-01-reference-fields, amended after
 * the 2026-12-02 gamma incident): every rebuild writes the v1 envelope
 * (`2025-11-15`, the stamp every deployed SDK accepts) carrying each entry's
 * format and references as additive attributes; a v1 entry written before the
 * attributes existed reads back with an empty format and empty references
 * while the legacy `format` attribute keeps travelling as it always did; and
 * the v2 stamp the rollout wrote in between stays readable.
 */
describe('ManifestDtoMapper.toDomain', () => {
  const mapper = new ManifestDtoMapper();

  it('reads a v2 document, carrying formatId and references per entry', () => {
    const manifest = mapper.toDomain({
      apiVersion: '2026-12-01',
      contents: [
        {
          id: 'content-1',
          name: 'Listino 1/2026',
          key: 'catalogo/listino-1-2026',
          locales: ['it-it', 'en-us'],
          formatId: 'fmt-catalogo',
          references: { brand: ['brand-1'], tags: ['tag-1', 'tag-2'] },
        },
        { id: 'content-2', name: 'VB Electric', key: 'brands/vb-electric', locales: ['it-it'], formatId: 'native:post:v01', references: {} },
      ],
    });

    expect(manifest.contents).toHaveLength(2);
    expect(manifest.contents[0]).toMatchObject({
      id: 'content-1',
      name: 'Listino 1/2026',
      key: 'catalogo/listino-1-2026',
      locales: ['it-it', 'en-us'],
      formatId: 'fmt-catalogo',
      references: { brand: ['brand-1'], tags: ['tag-1', 'tag-2'] },
    });
    expect(manifest.contents[1]).toMatchObject({ formatId: 'native:post:v01', references: {} });
  });

  it('reads the seeded v1 document with an empty formatId and empty references, keeping the legacy format attribute', () => {
    const manifest = mapper.toDomain({
      apiVersion: '2025-11-15',
      contents: [{ id: 'content-1', name: 'Name', key: 'key', format: 'legacy', locales: ['it-it'] }],
    });

    expect(manifest.contents[0]).toMatchObject({
      id: 'content-1',
      name: 'Name',
      key: 'key',
      locales: ['it-it'],
      format: 'legacy',
      formatId: '',
      references: {},
    });
  });

  it('reads the empty seeded v1 document', () => {
    const manifest = mapper.toDomain({ apiVersion: '2025-11-15', contents: [] });
    expect(manifest.contents).toEqual([]);
  });

  it('refuses an unknown apiVersion', () => {
    expect(() => mapper.toDomain({ apiVersion: '1999-01-01', contents: [] })).toThrow(WaldeUnexpectedError);
  });

  it('reads a v1 document carrying formatId and references', () => {
    const manifest = mapper.toDomain({
      apiVersion: '2025-11-15',
      contents: [
        { id: 'content-1', name: 'Listino 1/2026', key: 'catalogo/listino-1-2026', locales: ['it-it', 'en-us'], formatId: 'fmt-catalogo', references: { brand: ['brand-1'], tags: ['tag-1', 'tag-2'] } },
        { id: 'content-2', name: 'VB Electric', key: 'brands/vb-electric', locales: ['it-it'], formatId: 'native:post:v01', references: {} },
      ],
    });

    expect(manifest.contents[0]).toMatchObject({
      id: 'content-1',
      name: 'Listino 1/2026',
      key: 'catalogo/listino-1-2026',
      locales: ['it-it', 'en-us'],
      formatId: 'fmt-catalogo',
      references: { brand: ['brand-1'], tags: ['tag-1', 'tag-2'] },
    });
    expect(manifest.contents[1]).toMatchObject({ formatId: 'native:post:v01', references: {} });
  });

  it('writes the v1 envelope carrying the format and the references, readable by the published 0.3.2 reader', () => {
    const publishedSdk = new PublishedSdk0_3_2ManifestReader();
    const v1 = mapper.domainToV1(new Manifest([
      { id: 'content-1', name: 'Name', key: 'key', format: 'legacy', locales: ['it-it'], formatId: 'fmt-1', references: { brand: ['brand-1'] } } as any,
      { id: 'content-2', name: 'VB Electric', key: 'brands/vb-electric', format: 'legacy', locales: ['it-it'], formatId: 'fmt-brand', references: {} } as any,
    ]));

    expect(v1).toEqual({
      apiVersion: '2025-11-15',
      contents: [
        { apiVersion: '2025-11-15', id: 'content-1', name: 'Name', key: 'key', format: 'legacy', locales: ['it-it'], formatId: 'fmt-1', references: { brand: ['brand-1'] } },
        { apiVersion: '2025-11-15', id: 'content-2', name: 'VB Electric', key: 'brands/vb-electric', format: 'legacy', locales: ['it-it'], formatId: 'fmt-brand', references: {} },
      ],
    });

    // The regression: the published reader accepts what the platform writes and
    // sees every entry, ignoring the attributes it does not know.
    const wire = JSON.parse(JSON.stringify(v1));
    expect(publishedSdk.toDomain(wire).contents).toEqual([
      { id: 'content-1', name: 'Name', key: 'key', format: 'legacy', locales: ['it-it'] },
      { id: 'content-2', name: 'VB Electric', key: 'brands/vb-electric', format: 'legacy', locales: ['it-it'] },
    ]);
    // ...and refuses the stamp the rollout wrote, which is why nothing writes it anymore.
    expect(() => publishedSdk.toDomain({ apiVersion: '2026-12-01', contents: [] })).toThrow('Unsupported manifest API version: 2026-12-01');
  });

  it('round-trips a written v1 document through the reader with no loss', () => {
    const manifest = new Manifest([
      { id: 'content-1', name: 'Name', key: 'key', format: 'legacy', locales: ['it-it'], formatId: 'fmt-1', references: { brand: ['brand-1'] } } as any,
    ]);
    expect(mapper.toDomain(JSON.parse(JSON.stringify(mapper.domainToV1(manifest))))).toEqual(manifest);
  });
});
