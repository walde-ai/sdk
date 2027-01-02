import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UiUploadCredentials } from '@/sdk/domain/entities';
import { WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { WaldeUploadError } from '@/sdk/domain/errors';
import { DefaultS3AssetFilesRepoFactory } from '@/sdk/infra/factories/s3-asset-files-repo-factory';
import { DefaultS3FilesRepoFactory } from '@/sdk/infra/factories/s3-files-repo-factory';
import { SiteFuture } from '@/sdk/infra/futures/site-future';
import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';

/**
 * A folder upload that lost files fails and names them (#2300). The tests go
 * through the public chain and the real S3 repositories; the bucket is fake.
 */
type Refusal = (key: string, attempt: number) => Error | undefined;

function s3Error(status: number | undefined, name: string, message: string = name, attempts: number = 1): Error {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status, attempts } });
}

const ACCESS_DENIED = (): Error => s3Error(403, 'AccessDenied', 'Access Denied');
const SLOW_DOWN = (): Error => s3Error(503, 'SlowDown', 'Please reduce your request rate.');

const SITE_FILES = {
  'about/index.html': 'new about page',
  'assets/app-2.css': 'new style',
  'assets/app-2.js': 'new script',
  'favicon.svg': 'new icon',
  'index.html': 'new page',
};

let folder: string;

function harness(refusal: Refusal = () => undefined, lifetimesMs: readonly number[] = [900_000]) {
  const objects = new Map<string, string>([['index.html', 'old page'], ['about/index.html', 'old about page']]);
  const puts: string[] = [];
  const sessions: string[] = [];
  const s3ClientFactory = {
    createS3Client: (credentials: UiUploadCredentials) => ({
      send: async ({ input }: { input: { Key: string; Body: Buffer } }) => {
        puts.push(input.Key);
        sessions.push(credentials.accessKey);
        const failure = refusal(input.Key, puts.filter((key) => key === input.Key).length);
        if (failure !== undefined) {
          throw failure;
        }
        objects.set(input.Key, Buffer.from(input.Body).toString('utf8'));
        return {};
      },
    }),
  };
  const requestCredentials = vi.fn(async () => {
    const issued = requestCredentials.mock.calls.length;
    const lifetimeMs = lifetimesMs[Math.min(issued, lifetimesMs.length) - 1]!;
    return new UiUploadCredentials(`session-${issued}`, 's', 't', new Date(Date.now() + lifetimeMs), 'eu-central-1', 'site-1-ui');
  });
  const parent = {
    uiUploadCredentialsRepo: { requestCredentials },
    assetUploadCredentialsRepo: { requestCredentials },
    s3FilesRepoFactory: new DefaultS3FilesRepoFactory(s3ClientFactory as never),
    s3AssetFilesRepoFactory: new DefaultS3AssetFilesRepoFactory(s3ClientFactory as never),
  };
  const site = new SiteFuture({ parent, sitesRepo: {}, siteId: 'site-1' } as never);
  return { objects, puts, sessions, requestCredentials, site };
}

/** Lets the pauses between the attempts pass at once. */
function skipPauses(): number[] {
  const pauses: number[] = [];
  const realSetTimeout = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((work: () => void, delayMs?: number) => {
    pauses.push(delayMs ?? 0);
    return realSetTimeout(work, 0);
  }) as never);
  return pauses;
}

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-folder-upload-'));
  for (const [name, content] of Object.entries(SITE_FILES)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), content);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('uploadUiFromFolder', () => {
  it('uploads every file, the pages after what they load and the root page last', async () => {
    const { site, puts, objects } = harness();

    const result = await site.uploadUiFromFolder({ path: folder }).resolve();

    expect(result.isOk()).toBe(true);
    expect(Object.fromEntries(objects)).toEqual(SITE_FILES);
    expect(puts.slice(-2)).toEqual(['about/index.html', 'index.html']);
  });

  it.each([true, false])('errs with the name of a refused file and keeps the pages that were there (with a callback: %s)', async (hasCallback) => {
    const { site, puts, objects } = harness((key) => (key === 'assets/app-2.js' ? ACCESS_DENIED() : undefined));
    const progress: Array<[number, number, string, boolean]> = [];

    const result = await site.uploadUiFromFolder({
      path: folder,
      ...(hasCallback ? { onProgress: (current, total, file, success) => { progress.push([current, total, file, success]); } } : {}),
    }).resolve();

    expect(result.isErr()).toBe(true);
    const error = result.unwrapErr();
    expect(error).toMatchObject({
      name: 'WaldeUploadError',
      failures: [{ path: 'assets/app-2.js' }],
      heldBack: ['about/index.html', 'index.html'],
    });
    expect(error.message).toContain('assets/app-2.js (Access Denied)');
    expect(error.message).toContain('The site still shows its previous pages');
    expect(error.message).toContain('about/index.html, index.html');
    expect(objects.get('index.html')).toBe('old page');
    expect(objects.get('about/index.html')).toBe('old about page');
    // The other files are still tried, and a refusal is not repeated.
    expect([...puts].sort()).toEqual(['assets/app-2.css', 'assets/app-2.js', 'favicon.svg']);
    if (hasCallback) {
      expect(progress.map(([current, total]) => [current, total])).toEqual([[1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
      expect(progress.filter(([, , , success]) => !success).map(([, , file]) => file)).toEqual(['assets/app-2.js', 'about/index.html', 'index.html']);
    }
  });

  it('names every file when all are refused', async () => {
    const { site } = harness(ACCESS_DENIED);
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    for (const name of Object.keys(SITE_FILES)) {
      expect(error.message).toContain(name);
    }
  });

  it('says that the pages are mixed when only some of them were replaced', async () => {
    fs.writeFileSync(path.join(folder, 'contact.html'), 'new contact page');
    const { site, objects } = harness((key) => (key === 'contact.html' ? ACCESS_DENIED() : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error.message).toContain('1 of its 3 pages is new, the others are the previous ones');
    expect(objects.get('about/index.html')).toBe('new about page');
    expect(objects.get('index.html')).toBe('old page');
  });

  it.each([
    ['a throttled write', SLOW_DOWN],
    ['a lost connection', () => s3Error(undefined, 'TimeoutError', 'socket hang up')],
    ['a session that S3 does not know yet', () => s3Error(403, 'InvalidAccessKeyId')],
  ])('sends %s again and succeeds', async (_name, failure) => {
    const pauses = skipPauses();
    const { site, objects } = harness((key, attempt) => (key === 'assets/app-2.js' && attempt <= 2 ? failure() : undefined));
    const result = await site.uploadUiFromFolder({ path: folder }).resolve();
    expect(result.isOk()).toBe(true);
    expect(Object.fromEntries(objects)).toEqual(SITE_FILES);
    expect(pauses).toContain(500);
  });

  it('gives up after the last pause, without trying every file of a large folder each time', async () => {
    for (let i = 0; i < 200; i += 1) {
      fs.writeFileSync(path.join(folder, `assets/chunk-${i}.js`), 'x');
    }
    const pauses = skipPauses();
    const { site, puts } = harness(SLOW_DOWN);
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr() as WaldeUploadError;
    // A file that was never sent carries no reason of another file.
    expect(new Set(error.failures.map(({ path: file }) => file))).toEqual(new Set(puts));
    expect(error.failures).toHaveLength(15);
    expect(error.heldBack).toHaveLength(190);
    // What the site shows comes before the names, which a reader may cut.
    expect(error.message.slice(0, 200)).toContain('The site still shows its previous pages');
    expect(error.message.indexOf('Push again')).toBeLessThan(error.message.indexOf('assets/'));
    for (const file of [...error.failures.map(({ path: failed }) => failed), ...error.heldBack]) {
      expect(error.message).toContain(file);
    }
    expect(pauses.filter((pause) => pause >= 500)).toEqual([500, 1_000, 2_000, 4_000]);
    expect(puts).toHaveLength(15);
  });

  it('starts the pauses over after an arrival', async () => {
    const pauses = skipPauses();
    // Three rounds without an arrival, then one arrival, then none again.
    const { site, puts } = harness((key) => (key === 'assets/app-2.js' || (key !== 'favicon.svg' && puts.length < 99) || puts.length < 9 ? SLOW_DOWN() : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error).toMatchObject({ name: 'WaldeUploadError' });
    expect(pauses.filter((pause) => pause >= 500)).toEqual([500, 1_000, 500, 1_000, 2_000, 4_000]);
  });

  it.each([
    ['its answer was lost', () => s3Error(undefined, 'TimeoutError', 'socket hang up'), 'It is unknown whether the site\'s page was replaced'],
    ['the S3 client repeated it and was refused', () => s3Error(403, 'AccessDenied', 'Access Denied', 2), 'It is unknown whether the site\'s page was replaced'],
    ['S3 refused it', ACCESS_DENIED, 'The site still shows its previous page.'],
  ])('says what is known of the only page when %s', async (_name, failure, siteState) => {
    skipPauses();
    fs.rmSync(path.join(folder, 'about'), { recursive: true });
    const { site } = harness((key) => (key === 'index.html' ? failure() : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr() as WaldeUploadError;
    expect(error.siteState).toContain(siteState);
  });

  it('remembers a lost answer when a later attempt is refused, and counts each kind of page', async () => {
    skipPauses();
    const { site } = harness((key, attempt) => (
      key === 'index.html' ? (attempt === 1 ? s3Error(undefined, 'TimeoutError', 'socket hang up') : ACCESS_DENIED()) : undefined
    ));
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr() as WaldeUploadError;
    expect(error.siteState).toContain('Of its 2 pages, new: 1, previous: 0, unknown because an answer to the upload may have been lost: 1.');
  });

  it.each([
    ['index.html', "It is unknown whether the site's page was replaced"],
    ['assets/app-2.css', "The site's page was not replaced."],
  ])('says what is known of the page when a first deploy loses the answer of %s', async (lost, siteState) => {
    const { site } = harness((key) => (key === lost ? s3Error(undefined, 'TimeoutError', 'socket hang up') : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder, firstDeploy: { placeholderEtags: ['x'] } }).resolve()).unwrapErr() as WaldeUploadError;
    expect(error.siteState).toContain(siteState);
  });

  it('shows the code of an error without a message', async () => {
    skipPauses();
    const { site } = harness((key) => (key === 'favicon.svg' ? Object.assign(new Error(''), { code: 'ECONNREFUSED' }) : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error.message).toContain('favicon.svg (ECONNREFUSED)');
  });

  it('ends the upload when nothing arrived for five minutes, however few attempts that took', async () => {
    skipPauses();
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { site, puts } = harness(() => { now += 360_000; return s3Error(undefined, 'TimeoutError', 'silent'); }, [86_400_000]);
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr() as WaldeUploadError;
    expect(puts).toHaveLength(1);
    expect(error.heldBack).toHaveLength(4);
  });

  it('starts the five minutes over after an arrival', async () => {
    skipPauses();
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    // Two failures of 200 seconds each, with arrivals between them.
    const { site } = harness((key, attempt) => {
      if (attempt > 1 || (key !== 'assets/app-2.css' && key !== 'about/index.html')) {
        return undefined;
      }
      now += 200_000;
      return s3Error(undefined, 'TimeoutError', 'silent');
    }, [86_400_000]);
    expect((await site.uploadUiFromFolder({ path: folder }).resolve()).isOk()).toBe(true);
  });

  it('lets no file that keeps failing stop the others', async () => {
    for (const name of ['a1.js', 'a2.js', 'a3.js']) {
      fs.writeFileSync(path.join(folder, name), 'x');
    }
    skipPauses();
    const { site, objects } = harness((key) => (/^a\d\.js$/.test(key) ? SLOW_DOWN() : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error).toMatchObject({ failures: [{ path: 'a1.js' }, { path: 'a2.js' }, { path: 'a3.js' }] });
    expect(objects.get('favicon.svg')).toBe('new icon');
    expect(objects.get('assets/app-2.js')).toBe('new script');
  });

  it('requests new credentials when they expire during the upload', async () => {
    skipPauses();
    const { site, sessions, requestCredentials } = harness((key, attempt) => (
      key === 'favicon.svg' && attempt === 1 ? s3Error(400, 'ExpiredToken') : undefined
    ));
    const result = await site.uploadUiFromFolder({ path: folder }).resolve();
    expect(result.isOk()).toBe(true);
    expect(requestCredentials).toHaveBeenCalledTimes(2);
    expect(sessions.at(-1)).toBe('session-2');
  });

  it.each([503, 429])('asks again for new credentials when the API answers %i once', async (statusCode) => {
    const pauses = skipPauses();
    const { site, requestCredentials } = harness((_key, attempt) => (attempt === 1 ? s3Error(400, 'ExpiredToken') : undefined));
    const issue = requestCredentials.getMockImplementation()!;
    requestCredentials.mockImplementation(async () => {
      if (requestCredentials.mock.calls.length === 2) {
        throw new WaldeUnexpectedError('Failed to request UI upload credentials', new WaldeNetworkError(`HTTP ${statusCode}`, undefined, { statusCode }));
      }
      return await issue();
    });
    expect((await site.uploadUiFromFolder({ path: folder }).resolve()).isOk()).toBe(true);
    expect(pauses).toContain(500);
  });

  it('names what is missing when new credentials are refused during the upload', async () => {
    skipPauses();
    const { site, requestCredentials } = harness((_key, attempt) => (attempt === 1 ? s3Error(400, 'ExpiredToken') : undefined));
    requestCredentials.mockImplementation(async () => {
      if (requestCredentials.mock.calls.length > 1) {
        throw new WaldeUnexpectedError('Failed to request UI upload credentials', new WaldeNetworkError('The session has ended', undefined, { statusCode: 401 }));
      }
      return new UiUploadCredentials('session-1', 's', 't', new Date(Date.now() + 900_000), 'eu-central-1', 'site-1-ui');
    });
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error.message).toContain('favicon.svg');
    expect(error.message).toContain('The session has ended');
    expect(requestCredentials).toHaveBeenCalledTimes(2);
  });

  it('names the file that stopped a first deploy, and those not sent', async () => {
    const { site, objects } = harness((key) => (key === 'assets/app-2.css' ? s3Error(400, 'BadDigest') : undefined));
    const error = (await site.uploadUiFromFolder({ path: folder, firstDeploy: { placeholderEtags: ['x'] } }).resolve()).unwrapErr();
    expect(error).toMatchObject({ name: 'WaldeUploadError', failures: [{ path: 'assets/app-2.css' }] });
    expect(error.message).toContain('assets/app-2.css (BadDigest)');
    expect(error.message).toContain('index.html');
    expect(objects.get('index.html')).toBe('old page');
  });
});

describe('what a UI folder publishes', () => {
  function write(...names: string[]): void {
    for (const name of names) {
      fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      fs.writeFileSync(path.join(folder, name), name);
    }
  }

  it('uploads folders of any name, and .well-known', async () => {
    const names = ['build/app.js', 'dist/app.css', '_nuxt/node_modules/vue.js', '.well-known/security.txt'];
    write(...names);
    const onLeftOut = vi.fn();
    const { site, puts } = harness();
    expect((await site.uploadUiFromFolder({ path: folder, onLeftOut }).resolve()).isOk()).toBe(true);
    expect(puts).toEqual(expect.arrayContaining(names));
    expect(onLeftOut).not.toHaveBeenCalled();
  });

  it.each([undefined, { placeholderEtags: ['x'] }])('never uploads secrets, history or installed packages, and names them (first deploy: %s)', async (firstDeploy) => {
    write('.env', '.env.production', '.git/config', 'nested/.npmrc', '.well-known/.env', 'package.json', 'node_modules/vue/index.js');
    const onLeftOut = vi.fn();
    const { site, puts } = harness();
    await site.uploadUiFromFolder({ path: folder, onLeftOut, ...(firstDeploy !== undefined ? { firstDeploy } : {}) }).resolve();
    expect([...puts].sort().filter((key) => !(key in SITE_FILES))).toEqual(['package.json']);
    expect(onLeftOut).toHaveBeenCalledTimes(1);
    expect([...onLeftOut.mock.calls[0]![0]].sort()).toEqual(['.env', '.env.production', '.git', '.well-known/.env', 'nested/.npmrc', 'node_modules']);
  });

  it.each([undefined, { placeholderEtags: ['x'] }])('errs for a folder without a file to publish (first deploy: %s)', async (firstDeploy) => {
    fs.rmSync(folder, { recursive: true });
    write('.env');
    const { site, puts } = harness();
    const error = (await site.uploadUiFromFolder({ path: folder, ...(firstDeploy !== undefined ? { firstDeploy } : {}) }).resolve()).unwrapErr();
    expect(error.message).toContain('holds no file to publish');
    expect(puts).toEqual([]);
    const check = await MakeWaldeWorkspace().checkBuiltUi({ path: folder }).resolve();
    expect(check.unwrapErr().message).toBe(error.message);
  });

  it.each([
    ['nowhere', 'missing.js', 'assets/link'],
    ['to itself', 'link', 'assets/link'],
    ['to a folder that holds it', '..', 'assets/link'],
    ['to another link that leads back', '../loop', 'assets/link/back'],
  ])('fails for a link %s, and names it', async (_name, target, named) => {
    fs.symlinkSync(target, path.join(folder, 'assets/link'));
    if (target === '../loop') {
      fs.mkdirSync(path.join(folder, 'loop'));
      fs.symlinkSync('.', path.join(folder, 'loop/back'));
    }
    const { site, puts } = harness();
    const error = (await site.uploadUiFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error.message).toContain(named);
    expect(puts).toEqual([]);
    expect((await MakeWaldeWorkspace().checkBuiltUi({ path: folder }).resolve()).unwrapErr().message).toBe(error.message);
  });

  it('follows two links to the same folder', async () => {
    fs.symlinkSync('assets', path.join(folder, 'a'));
    fs.symlinkSync('assets', path.join(folder, 'b'));
    const { site, puts } = harness();
    expect((await site.uploadUiFromFolder({ path: folder }).resolve()).isOk()).toBe(true);
    expect(puts).toEqual(expect.arrayContaining(['a/app-2.js', 'b/app-2.js', 'assets/app-2.js']));
  });

  it('tells a source folder by the files at its top level', async () => {
    const check = async () => (await MakeWaldeWorkspace().checkBuiltUi({ path: folder }).resolve()).unwrap();
    write('vendor/package.json');
    expect(await check()).toEqual({ sourceMarkers: [] });
    write('package.json', 'walde.json');
    expect(await check()).toEqual({ sourceMarkers: ['package.json', 'walde.json'] });
  });
});

describe('a link in the built UI folder', () => {
  let workspace: string;
  let outside: string;
  let dist: string;

  /** Writes files below the workspace, each with its own path as its content. */
  function write(...names: string[]): void {
    for (const name of names) {
      fs.mkdirSync(path.dirname(path.join(workspace, name)), { recursive: true });
      fs.writeFileSync(path.join(workspace, name), name);
    }
  }

  function link(target: string, name: string): void {
    fs.symlinkSync(target, path.join(dist, name));
  }

  /** Pushes the folder; answers what the site got, by key, and what was left out. */
  async function push(params: { path?: string; workspaceRoot?: string } = { workspaceRoot: workspace }): Promise<{ published: Record<string, string>; leftOut: string[] }> {
    const leftOut: string[] = [];
    const { site, puts, objects } = harness();
    const result = await site.uploadUiFromFolder({ path: dist, onLeftOut: (paths) => leftOut.push(...paths), ...params }).resolve();
    expect(result.isErr() ? result.unwrapErr() : undefined).toBeUndefined();
    return { published: Object.fromEntries(puts.map((key) => [key, objects.get(key)!])), leftOut };
  }

  beforeEach(() => {
    workspace = path.join(folder, '.work/shop');
    outside = path.join(folder, 'outside');
    dist = path.join(workspace, 'dev/ui/dist');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'notes.txt'), 'SECRET');
    write('dev/ui/dist/index.html', 'dev/ui/dist/app.js', 'dev/ui/.env', '.git/hooks/config', 'dev/ui/package.json', 'dev/ui/node_modules/vue/index.js', 'shared/logo.svg', 'shared/fonts/a.woff2', 'shared/.env');
  });

  it.each([
    ['a private name above the folder', () => link('../.env', 'config')],
    ['a private name in the same folder', () => { write('dev/ui/dist/.env'); link('.env', 'config'); }],
    ['a file below a private name', () => link('../../../.git/hooks/config', 'config')],
    ['a folder below a private name', () => link('../../../.git/hooks', 'config')],
    ['an installed package', () => link('../node_modules/vue', 'config')],
    ['a file outside the workspace', () => link(path.join(outside, 'notes.txt'), 'config')],
    ['a folder outside the workspace', () => link(outside, 'config')],
    ['another link, which leads to a private name', () => { fs.symlinkSync('dev/ui/.env', path.join(workspace, 'plain')); link('../../../plain', 'config'); }],
  ])('to %s is left out and named', async (_name, make) => {
    make();
    const { published, leftOut } = await push();
    expect(published).toEqual({ 'app.js': 'dev/ui/dist/app.js', 'index.html': 'dev/ui/dist/index.html' });
    expect(leftOut.filter((name) => name !== '.env')).toEqual(['config']);
  });

  it('to an ordinary file or folder of the workspace is published, without the private names in the folder', async () => {
    fs.symlinkSync('shared/logo.svg', path.join(workspace, 'brand.svg'));
    fs.symlinkSync(outside, path.join(workspace, 'shared/elsewhere'));
    link('../../../shared', 'shared');
    link('../../../brand.svg', 'brand.svg');
    link('app.js', 'main.js');
    const { published, leftOut } = await push();
    expect(published).toEqual({
      'app.js': 'dev/ui/dist/app.js',
      'brand.svg': 'shared/logo.svg',
      'index.html': 'dev/ui/dist/index.html',
      'main.js': 'dev/ui/dist/app.js',
      'shared/fonts/a.woff2': 'shared/fonts/a.woff2',
      'shared/logo.svg': 'shared/logo.svg',
    });
    expect(leftOut.sort()).toEqual(['shared/.env', 'shared/elsewhere']);
  });

  it('may lead anywhere in the built folder, also when that lies below a private name', async () => {
    write('.output/public/index.html', '.output/public/app.js', '.output/server/keys.json');
    fs.rmSync(dist, { recursive: true });
    fs.symlinkSync('../../.output/public', dist);
    link('app.js', 'main.js');
    link('../server/keys.json', 'keys.json');
    const { published, leftOut } = await push();
    expect(Object.keys(published).sort()).toEqual(['app.js', 'index.html', 'main.js']);
    expect(leftOut).toEqual(['keys.json']);
  });

  it('is judged in a workspace that is itself reached through a link', async () => {
    const entrance = path.join(folder, 'entrance');
    fs.symlinkSync(workspace, entrance);
    link('../../../shared/logo.svg', 'logo.svg');
    link('../.env', 'config');
    for (const [uiPath, workspaceRoot] of [[path.join(entrance, 'dev/ui/dist'), entrance], [dist, entrance], [path.join(entrance, 'dev/ui/dist'), workspace]] as const) {
      const { published, leftOut } = await push({ path: uiPath, workspaceRoot });
      expect(published['logo.svg']).toBe('shared/logo.svg');
      expect(leftOut).toEqual(['config']);
    }
  });

  it('may not leave the built folder when no workspace is given', async () => {
    link('app.js', 'main.js');
    link('../../../shared/logo.svg', 'logo.svg');
    const { published, leftOut } = await push({});
    expect(Object.keys(published).sort()).toEqual(['app.js', 'index.html', 'main.js']);
    expect(leftOut).toEqual(['logo.svg']);
  });

  it('is judged the same by the check, and named when nothing else is in the folder', async () => {
    fs.rmSync(dist, { recursive: true });
    fs.mkdirSync(dist);
    link('../../../shared/logo.svg', 'logo.svg');
    const check = async (workspaceRoot?: string) => await MakeWaldeWorkspace().checkBuiltUi({ path: dist, ...(workspaceRoot !== undefined ? { workspaceRoot } : {}) }).resolve();
    expect((await check(workspace)).isOk()).toBe(true);
    const { site } = harness();
    const error = (await site.uploadUiFromFolder({ path: dist }).resolve()).unwrapErr();
    expect(error.message).toContain('holds no file to publish');
    expect(error.message).toContain('logo.svg');
    expect((await check()).unwrapErr().message).toBe(error.message);
  });
});

describe('uploadAssetsFromFolder', () => {
  it('errs with the name of a refused file and uploads the others', async () => {
    const { site, objects } = harness((key) => (key === '_walde/assets/favicon.svg' ? ACCESS_DENIED() : undefined));
    const error = (await site.uploadAssetsFromFolder({ path: folder }).resolve()).unwrapErr();
    expect(error).toMatchObject({ name: 'WaldeUploadError', failures: [{ path: 'favicon.svg' }], heldBack: [] });
    expect(error.message).toContain('favicon.svg (Access Denied)');
    expect(objects.get('_walde/assets/assets/app-2.js')).toBe('new script');
  });

  it('succeeds when every file arrived', async () => {
    const { site } = harness();
    expect((await site.uploadAssetsFromFolder({ path: folder }).resolve()).isOk()).toBe(true);
  });
});
