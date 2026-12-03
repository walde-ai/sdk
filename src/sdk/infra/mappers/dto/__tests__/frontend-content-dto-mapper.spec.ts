import { describe, it, expect } from 'vitest';
import { FrontendContentDtoMapper } from '../frontend-content-dto-mapper';
import {
  FormatPart,
  MarkdownPart,
  KeyValuePart,
  StringPart,
  TextPart,
  DatePart,
  NumberPart,
  ImagePart,
  FilePart,
  SelectPart,
  ReferencePart,
  ReferenceListPart,
} from '@/sdk/domain/entities';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';

/**
 * Builds a minimal v1 frontend-content contract whose single part carries
 * the given format token.
 */
const contractWithPartFormat = (format: string): Record<string, unknown> => ({
  apiVersion: '2025-11-15',
  name: 'Tiramisu',
  key: 'recipes/tiramisu',
  format: { id: 'native:post:v01', name: 'Post' },
  parts: { servings: { data: 4, format } },
});

describe('FrontendContentDtoMapper.toDomain part routing', () => {
  const mapper = new FrontendContentDtoMapper();

  const cases: Array<{ token: string; expected: new () => FormatPart }> = [
    { token: 'markdown', expected: MarkdownPart },
    { token: 'keyvalue', expected: KeyValuePart },
    { token: 'string', expected: StringPart },
    { token: 'text', expected: TextPart },
    { token: 'date', expected: DatePart },
    { token: 'number', expected: NumberPart },
    { token: 'image', expected: ImagePart },
    { token: 'file', expected: FilePart },
    { token: 'select', expected: SelectPart },
    { token: 'reference', expected: ReferencePart },
    { token: 'referenceList', expected: ReferenceListPart },
  ];

  it.each(cases)('routes the $token token to its part class', ({ token, expected }) => {
    const content = mapper.toDomain(contractWithPartFormat(token));
    const part = content.parts['servings'];
    expect(part).toBeDefined();
    expect(part?.getFormatPart()).toBeInstanceOf(expected);
    expect(part?.getFormatPart().name).toBe(token);
  });

  it('throws WaldeUnexpectedError for an unknown token', () => {
    expect(() => mapper.toDomain(contractWithPartFormat('geopoint'))).toThrow(WaldeUnexpectedError);
  });
});

// The reference and select part shapes on the frontend read side (spec
// issues/2026-12-01-reference-fields): a frontend reads a reference as a
// content id and a list as an array of ids, the data travelling untouched.
describe('FrontendContentDtoMapper.toDomain reference and select parts', () => {
  const mapper = new FrontendContentDtoMapper();

  it('hands back the reference id, the id array, and the select string as the data, untouched', () => {
    const content = mapper.toDomain({
      apiVersion: '2025-11-15',
      name: 'Listino 1/2026',
      key: 'catalogo/listino-1-2026',
      format: { id: 'fmt-catalogo', name: 'Catalogo' },
      parts: {
        brand: { data: '1fwsl7uqtdo8wukfvwfyh', format: 'reference' },
        tags: { data: ['0vqtepoyyxdgc5i888qdm', '1fwsl7uqtdo8wukfvwfyh'], format: 'referenceList' },
        region: { data: 'Lazio e Umbria', format: 'select' },
        noBrand: { data: '', format: 'reference' },
        noTags: { data: [], format: 'referenceList' },
      },
    });

    expect(content.parts['brand']?.getData()).toBe('1fwsl7uqtdo8wukfvwfyh');
    expect(content.parts['tags']?.getData()).toEqual(['0vqtepoyyxdgc5i888qdm', '1fwsl7uqtdo8wukfvwfyh']);
    expect(content.parts['region']?.getData()).toBe('Lazio e Umbria');
    expect(content.parts['noBrand']?.getData()).toBe('');
    expect(content.parts['noTags']?.getData()).toEqual([]);
  });
});
