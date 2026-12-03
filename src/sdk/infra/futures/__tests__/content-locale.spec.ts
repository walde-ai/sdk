import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { ContentFuture, DEFAULT_CONTENT_LOCALE } from '@/sdk/infra/futures/content-future';
import { ContentIterator } from '@/sdk/infra/futures/content-iterator';
import { ParseContentFile } from '@/sdk/domain/interactors/content/parse-content-file';
import { PushContent } from '@/sdk/domain/interactors/content/push-content';
import type { ContentFileReader } from '@/sdk/domain/ports/in/content-file-reader';
import type { ContentFileWriter } from '@/sdk/domain/ports/out/content-file-writer';
import type { ContentRepo } from '@/sdk/domain/ports/out/content-repo';
import { Content, ContentState } from '@/sdk/domain/entities';

const FRONTMATTER = { name: 'Catalogo', key: 'cataloghi/catalogo', format: 'native:post:v01' };

function makeContentRepo() {
  const repo = {
    pushContent: vi.fn(async (content: Content) => new Content('content-1', content.siteId, content.name, content.key, content.state, content.formatId)),
    publishContent: vi.fn(async () => ({ id: 'content-1' })),
    get: vi.fn(),
    list: vi.fn(async () => []),
  };
  return repo as unknown as ContentRepo & { pushContent: ReturnType<typeof vi.fn>; publishContent: ReturnType<typeof vi.fn> };
}

function makeFileReader() {
  return { readContentFile: vi.fn(async () => ({ frontmatter: FRONTMATTER, body: '# Ciao' })) } as unknown as ContentFileReader;
}

function makeFileWriter() {
  return { updateContentFile: vi.fn(async () => {}) } as unknown as ContentFileWriter;
}

describe('ParseContentFile', () => {
  it('puts the params locale on the built version', () => {
    const { contentVersion } = new ParseContentFile().execute(FRONTMATTER, '# Ciao', { siteId: 'site-1', locale: 'it-it' });
    expect(contentVersion.locale).toBe('it-it');
  });

  it('cloneWithNewContentId keeps the locale', () => {
    const { contentVersion } = new ParseContentFile().execute(FRONTMATTER, '# Ciao', { siteId: 'site-1', locale: 'fr-fr' });
    expect(contentVersion.cloneWithNewContentId('content-9').locale).toBe('fr-fr');
  });
});

describe('PushContent', () => {
  it('threads the locale into the version handed to the repository', async () => {
    const contentRepo = makeContentRepo();
    const result = await new PushContent(contentRepo, makeFileReader(), makeFileWriter()).execute('site-1', '/tmp/post.md', 'it-it');

    expect(result.id).toBe('content-1');
    expect(contentRepo.pushContent).toHaveBeenCalledTimes(1);
    const [, version] = contentRepo.pushContent.mock.calls[0]! as [Content, { locale: string }];
    expect(version.locale).toBe('it-it');
  });
});

describe('ContentFuture locale', () => {
  function writePost(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-content-locale-'));
    const file = path.join(dir, 'post.md');
    fs.writeFileSync(file, '---\nname: Catalogo\nkey: cataloghi/catalogo\nformat: native:post:v01\n---\n\n# Ciao');
    return file;
  }

  it('publishes a file in the SDK default locale when none is given', async () => {
    const contentRepo = makeContentRepo();
    const parent = { getConfig: () => ({ contentRepo }) };
    const file = writePost();
    try {
      const future = new ContentFuture({ parent, siteId: 'site-1', filePath: file });

      const result = await future.resolve();

      expect(result.isOk()).toBe(true);
      if (result.isErr()) {
        throw result.error;
      }
      const [, version] = contentRepo.pushContent.mock.calls[0]! as [Content, { locale: string }];
      expect(version.locale).toBe(DEFAULT_CONTENT_LOCALE);
      expect(DEFAULT_CONTENT_LOCALE).toBe('en-us');
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it('publishes a file in the explicit locale', async () => {
    const contentRepo = makeContentRepo();
    const parent = { getConfig: () => ({ contentRepo }) };
    const file = writePost();
    try {
      const future = new ContentFuture({ parent, siteId: 'site-1', filePath: file, locale: 'it-it' });

      const result = await future.resolve();

      expect(result.isOk()).toBe(true);
      const [, version] = contentRepo.pushContent.mock.calls[0]! as [Content, { locale: string }];
      expect(version.locale).toBe('it-it');
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it('applies the SDK default to an inline publish that names no locale', async () => {
    const contentRepo = makeContentRepo();
    const parent = { getConfig: () => ({ contentRepo }) };
    const future = new ContentFuture({
      parent,
      siteId: 'site-1',
      inline: { key: 'home/main', name: 'Home', metadata: {}, body: '# Hello' },
    });

    await future.resolve();

    expect((contentRepo.publishContent.mock.calls[0]![0] as { locale: string }).locale).toBe('en-us');
  });

  it('publishes inline in the locale the accessor resolved', async () => {
    const contentRepo = makeContentRepo();
    const parent = { getConfig: () => ({ contentRepo }) };
    const future = new ContentFuture({
      parent,
      siteId: 'site-1',
      inline: { key: 'home/main', name: 'Home', metadata: {}, body: '# Hello', locale: 'it-it' },
    });

    await future.resolve();

    expect(contentRepo.publishContent).toHaveBeenCalledTimes(1);
    expect((contentRepo.publishContent.mock.calls[0]![0] as { locale: string }).locale).toBe('it-it');
  });
});

describe('ContentIterator locale', () => {
  function makeFolder(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-iterator-locale-'));
    fs.writeFileSync(path.join(dir, 'a.md'), '---\nname: A\nkey: a\nformat: native:post:v01\n---\n\nA');
    fs.writeFileSync(path.join(dir, 'b.md'), '---\nname: B\nkey: b\nformat: native:post:v01\n---\n\nB');
    return dir;
  }

  it('publishes every file in its locale', async () => {
    const contentRepo = makeContentRepo();
    const parent = { getConfig: () => ({ contentRepo }) };
    const folder = makeFolder();
    try {
      const iterator = new ContentIterator({ parent, siteId: 'site-1', folderPath: folder, locale: 'it-it', onProgress: () => {} });
      const result = await iterator.resolve();

      expect(result.isOk()).toBe(true);
      expect(contentRepo.pushContent).toHaveBeenCalledTimes(2);
      for (const call of contentRepo.pushContent.mock.calls as Array<[Content, { locale: string }]>) {
        expect(call[1].locale).toBe('it-it');
      }
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
