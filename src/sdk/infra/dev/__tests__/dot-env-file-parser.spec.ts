import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { DotEnvFileParser } from '@/sdk/infra/dev/dot-env-file-parser';

describe('DotEnvFileParser', () => {
  const parser = new DotEnvFileParser();

  it('parses KEY=value lines, skips comments/blanks, strips matching quotes, and does no expansion', () => {
    const content = [
      '# Comment line',
      '',
      'API_BASE_URL=https://api.example.com',
      'DOUBLE_QUOTED="hello $WORLD\\nliteral"',
      "SINGLE_QUOTED='value=with=equals'",
      'UNMATCHED_QUOTE="keep-me',
      '   ',
    ].join('\n');

    const map = parser.parse({ content, filePath: 'dev/cloud/.env.local' });
    expect(map.get('API_BASE_URL')).toBe('https://api.example.com');
    expect(map.get('DOUBLE_QUOTED')).toBe('hello $WORLD\\nliteral');
    expect(map.get('SINGLE_QUOTED')).toBe('value=with=equals');
    expect(map.get('UNMATCHED_QUOTE')).toBe('"keep-me');
  });

  it('throws WaldeConfigurationError naming file and line for a line without =', () => {
    const content = 'API_URL=https://a.test\nBROKEN_LINE\n';
    expect(() => parser.parse({ content, filePath: 'dev/cloud/.env.local' })).toThrow(WaldeConfigurationError);
    expect(() => parser.parse({ content, filePath: 'dev/cloud/.env.local' })).toThrow(/dev\/cloud\/\.env\.local:2/);
  });

  it('throws WaldeConfigurationError naming file and line for an invalid or reserved name', () => {
    expect(() =>
      parser.parse({ content: 'bad_name=123', filePath: 'dev/cloud/.env.local' }),
    ).toThrow(/dev\/cloud\/\.env\.local:1/);

    expect(() =>
      parser.parse({ content: 'WALDE_SECRET=123', filePath: 'dev/cloud/.env.local' }),
    ).toThrow(/dev\/cloud\/\.env\.local:1/);
  });
});
