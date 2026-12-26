import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StepPostDraft } from '@/sdk/domain/entities/case/step-post-rules';
import type { NewTaskCaseFile } from '@/sdk/domain/entities/task-case';
import { WaldeCaseError } from '@/sdk/domain/errors';
import type { StepCaseFileUpload, UploadedStepCaseFile } from '@/sdk/domain/ports/out/step-case-files';
import { RecordingTaskLogger } from '../../task-testing';
import { CasePostCollector } from '../case-post-collector';

const comment = (text: string): StepPostDraft => ({ kind: 'comment', commentKind: 'note', text });
const note = (text: string): unknown => ({ kind: 'comment', commentKind: 'note', text });
const tag = (key: string, value: string): StepPostDraft => ({ kind: 'tag', key, value });
const pdf = (body: Uint8Array | string = 'one', name = 'invoice.pdf'): NewTaskCaseFile => ({ name, contentType: 'application/pdf', body });
const idOf = ({ sha256 }: StepCaseFileUpload): string => sha256.slice(0, 32);
const stored = async (file: StepCaseFileUpload): Promise<UploadedStepCaseFile> => ({ kind: 'uploaded', fileId: idOf(file) });

/** Every line, as its severity, its message and its fields. */
const linesOf = (logger: RecordingTaskLogger): unknown[] => logger.entries().map(({ severity, message, fields }) => [severity, message, fields]);

const TOO_MANY = 'An attempt posts at most 20 times to its case, 10 of them files.';

describe('CasePostCollector', () => {
  let logger: RecordingTaskLogger;
  let collector: CasePostCollector;

  beforeEach(() => {
    logger = new RecordingTaskLogger();
    collector = new CasePostCollector(logger);
  });

  it('answers the posts in their order, as the rules leave them', () => {
    collector.add(comment('  No stock for 4711\n'));
    collector.add({ kind: 'title', title: ' Order 7 ' });
    collector.add({ kind: 'category', category: 'orders/new' });
    collector.add(tag('sku', '4711'));
    expect(collector.close()).toEqual({
      posts: [note('No stock for 4711'), { kind: 'title', title: 'Order 7' }, { kind: 'category', category: 'orders/new' }, { kind: 'tag', key: 'sku', value: '4711' }],
      droppedPosts: [],
    });
    expect(linesOf(logger)).toEqual([]);
  });

  it('counts the last title, category and value of each tag, and gives it the place of a new post', () => {
    for (const draft of [{ kind: 'title', title: 'a' }, tag('x', '1'), { kind: 'category', category: 'orders' }, tag('y', '1'), { kind: 'title', title: 'b' }, tag('x', '2'), { kind: 'category', category: 'refunds' }] as StepPostDraft[]) {
      collector.add(draft);
    }
    expect(collector.close().posts).toEqual([
      { kind: 'tag', key: 'y', value: '1' },
      { kind: 'title', title: 'b' },
      { kind: 'tag', key: 'x', value: '2' },
      { kind: 'category', category: 'refunds' },
    ]);
  });

  it('drops a value that breaks a rule, warns, and keeps the one before it', () => {
    collector.add({ kind: 'title', title: 'Order 7' });
    expect(collector.add({ kind: 'title', title: 'two\nlines' })).toBeNull();
    const { posts, droppedPosts } = collector.close();
    expect(posts).toEqual([{ kind: 'title', title: 'Order 7' }]);
    expect(droppedPosts).toEqual([{ kind: 'title', code: 'case/invalid-title', message: 'The title must be one line of 1 to 120 characters.' }]);
    expect(linesOf(logger)).toEqual([['WARN', 'Case post dropped', { kind: 'title', code: 'case/invalid-title', reason: droppedPosts[0].message }]]);
  });

  it('keeps 20 posts, and lets a full attempt still replace a tag', () => {
    for (let index = 0; index < 20; index += 1) {
      collector.add(tag(`tag-${index}`, 'a'));
    }
    collector.add(comment('one more'));
    collector.add(tag('tag-0', 'b'));
    const { posts, droppedPosts } = collector.close();
    expect(posts).toHaveLength(20);
    expect(posts.at(-1)).toEqual({ kind: 'tag', key: 'tag-0', value: 'b' });
    expect(droppedPosts).toEqual([{ kind: 'comment', code: 'case/too-many-posts', message: TOO_MANY }]);
  });

  it('keeps 32,768 bytes of posts, and a small one after one that is too large', () => {
    for (let index = 0; index < 5; index += 1) {
      collector.add(comment('€'.repeat(2_000)));
    }
    expect(collector.add(comment('€'.repeat(2_000)))).toBeNull();
    expect(collector.add(comment('small'))).toEqual(note('small'));
    const { posts, droppedPosts } = collector.close();
    expect(posts).toHaveLength(6);
    expect(droppedPosts).toEqual([{ kind: 'comment', code: 'case/posts-too-large', message: 'The posts of an attempt have at most 32768 bytes together.' }]);
  });

  it('lists at most 20 dropped posts, and logs each', () => {
    for (let index = 0; index < 25; index += 1) {
      collector.add(comment(''));
    }
    expect(collector.close().droppedPosts).toHaveLength(20);
    expect(linesOf(logger)).toHaveLength(25);
  });

  it('drops what comes after the end, and says that something was not awaited', () => {
    const collected = collector.close();
    expect(collector.add(comment('late'))).toBeNull();
    expect(collected).toEqual({ posts: [], droppedPosts: [] });
    expect(linesOf(logger)).toEqual([['WARN', expect.stringContaining('Await'), { kind: 'comment' }]]);
  });

  describe('a file', () => {
    it('is uploaded with its hash, and posted with the id of the platform', async () => {
      const upload = vi.fn(stored);
      const id = await collector.attach({ ...pdf('città'), name: ' Rechnung.pdf ', contentType: 'Application/PDF; charset=utf-8' }, upload);
      const sha256 = createHash('sha256').update('città').digest('hex');
      expect(upload).toHaveBeenCalledWith({ name: 'Rechnung.pdf', contentType: 'application/pdf', sizeBytes: 6, sha256, body: new TextEncoder().encode('città') });
      expect(collector.close().posts).toEqual([{ kind: 'file', fileId: id, name: 'Rechnung.pdf' }]);
    });

    it('is uploaded and posted once when the handler attaches it twice, also at the same moment', async () => {
      const upload = vi.fn(stored);
      const ids = await Promise.all([collector.attach(pdf(), upload), collector.attach(pdf(), upload)]);
      ids.push(await collector.attach(pdf(), upload));
      expect(new Set(ids).size).toBe(1);
      expect(upload).toHaveBeenCalledTimes(1);
      await collector.attach(pdf('one', 'copy.pdf'), upload);
      expect(collector.close().posts).toHaveLength(2);
    });

    it('is not posted when the case has it, and leaves its place to another', async () => {
      const attached = async (): Promise<UploadedStepCaseFile> => ({ kind: 'attached', fileId: 'known' });
      for (let index = 0; index < 11; index += 1) {
        expect(await collector.attach(pdf(`${index}`), attached)).toBe('known');
      }
      expect(collector.close().posts).toEqual([]);
    });

    it('takes its place before the upload, so parallel calls keep the limit of ten', async () => {
      const calls = Array.from({ length: 11 }, (_, index) => collector.attach(pdf(`${index}`), stored));
      const settled = await Promise.allSettled(calls);
      expect(settled.map(({ status }) => status)).toEqual([...Array.from({ length: 10 }, () => 'fulfilled'), 'rejected']);
      await expect(calls[10]).rejects.toMatchObject({ reason: 'too-many-posts', message: TOO_MANY });
      const { posts, droppedPosts } = collector.close();
      expect(posts).toHaveLength(10);
      // The handler learns of it from the rejection.
      expect(droppedPosts).toEqual([]);
    });

    it('keeps its place in the order while other posts come', async () => {
      let finish = (): void => undefined;
      const slow = collector.attach(pdf(), async (file) => {
        await new Promise<void>((resolve) => { finish = resolve; });
        return stored(file);
      });
      collector.add(comment('after'));
      finish();
      const fileId = await slow;
      expect(collector.close().posts).toEqual([{ kind: 'file', fileId, name: 'invoice.pdf' }, note('after')]);
    });

    it('gives its place back when the upload fails, and can be tried again', async () => {
      const failing = vi.fn(async (): Promise<UploadedStepCaseFile> => { throw new Error('the storage answered 503'); });
      for (let index = 0; index < 11; index += 1) {
        await expect(collector.attach(pdf(), failing)).rejects.toThrow('the storage answered 503');
      }
      expect(failing).toHaveBeenCalledTimes(11);
      await collector.attach(pdf(), stored);
      expect(collector.close().posts).toHaveLength(1);
      expect(linesOf(logger)[0]).toEqual(['WARN', 'Case file not attached', { reason: 'the storage answered 503' }]);
    });

    it.each([
      ['a name with a path', { ...pdf(), name: 'a/b.pdf' }],
      ['no content type', { ...pdf(), contentType: 'pdf' }],
      ['no contents', pdf('')],
      ['contents of another kind', { ...pdf(), body: 7 as unknown as string }],
    ])('is refused with %s before any upload', async (_, file) => {
      const upload = vi.fn(stored);
      await expect(collector.attach(file, upload)).rejects.toMatchObject({ reason: 'invalid-file' });
      expect(upload).not.toHaveBeenCalled();
    });

    it('is not posted when the handler ended during its upload', async () => {
      let finish = (): void => undefined;
      const slow = collector.attach(pdf(), async (file) => {
        await new Promise<void>((resolve) => { finish = resolve; });
        return stored(file);
      });
      expect(collector.close().posts).toEqual([]);
      expect(linesOf(logger)).toEqual([['WARN', expect.stringContaining('Await attachFile'), { files: 1 }]]);
      finish();
      await slow;
    });

    it('is refused after the end', async () => {
      collector.close();
      await expect(collector.attach(pdf(), stored)).rejects.toThrow(new WaldeCaseError('step-ended', 'This attempt has ended, so it can no longer use the files of its case.'));
    });

    it('that nobody awaits does not end the process when it fails', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      void collector.attach(pdf(), async () => { throw new Error('lost'); });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      process.off('unhandledRejection', unhandled);
      expect(unhandled).not.toHaveBeenCalled();
      expect(linesOf(logger)).toEqual([['WARN', 'Case file not attached', { reason: 'lost' }]]);
    });
  });
});
