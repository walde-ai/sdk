import { describe, expect, it, vi } from 'vitest';

import type { TaskCase, TaskCaseFile } from '@/sdk/domain/entities/task-case';
import type { IStepCaseFiles, StepCaseFileUpload } from '@/sdk/domain/ports/out/step-case-files';
import { WaldeSystemError, WaldeUsageError } from '@/sdk/domain/errors';
import { RecordingTaskLogger } from '../../task-testing';
import { CasePostCollector } from '../case-post-collector';
import { LogOnlyCase } from '../log-only-case';
import { StepCase } from '../step-case';

/** Every line, as its severity, its message and its fields. */
const linesOf = (logger: RecordingTaskLogger): unknown[] => logger.entries().map(({ severity, message, fields }) => [severity, message, fields]);

const PDF = { name: 'invoice.pdf', contentType: 'application/pdf', body: 'one' };
const OPENED: TaskCaseFile = { id: 'file-1', name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 3, body: new Uint8Array([1, 2, 3]) };

function post(taskCase: TaskCase): void {
  taskCase.comment('No stock for 4711', { kind: 'problem' });
  taskCase.comment('Asked the supplier');
  taskCase.setTitle('Order 7');
  taskCase.setCategory('orders/new');
  taskCase.setTag('sku', '4711');
}

const POSTS = [
  { kind: 'comment', commentKind: 'problem', text: 'No stock for 4711' },
  { kind: 'comment', commentKind: 'note', text: 'Asked the supplier' },
  { kind: 'title', title: 'Order 7' },
  { kind: 'category', category: 'orders/new' },
  { kind: 'tag', key: 'sku', value: '4711' },
];

/** What a task written in JavaScript can do, which the types refuse. */
function postNonsense(taskCase: TaskCase): void {
  const untyped = taskCase as unknown as Record<string, (...values: unknown[]) => void>;
  untyped.comment();
  untyped.comment('text', { kind: 'remark' });
  untyped.setTitle(7);
  untyped.setCategory(null);
  untyped.setTag('sku');
}

describe('StepCase', () => {
  const caseOver = (files: IStepCaseFiles | null): { stepCase: StepCase; collector: CasePostCollector; logger: RecordingTaskLogger } => {
    const logger = new RecordingTaskLogger();
    const collector = new CasePostCollector(logger);
    return { stepCase: new StepCase({ collector, files }), collector, logger };
  };

  it('keeps each post for the result and logs none', () => {
    const { stepCase, collector, logger } = caseOver(null);
    post(stepCase);
    expect(collector.close()).toEqual({ posts: POSTS, droppedPosts: [] });
    expect(linesOf(logger)).toEqual([]);
  });

  it('never throws, whatever it is given', () => {
    const { stepCase, collector } = caseOver(null);
    postNonsense(stepCase);
    expect(collector.close().droppedPosts.map(({ code }) => code)).toEqual([
      'case/invalid-comment', 'case/invalid-comment', 'case/invalid-title', 'case/unknown-category', 'case/invalid-tag',
    ]);
  });

  it('uploads and opens files through the platform', async () => {
    const files = { upload: vi.fn(async (_file: StepCaseFileUpload) => ({ kind: 'uploaded', fileId: 'file-1' }) as const), open: vi.fn(async () => OPENED) };
    const { stepCase, collector } = caseOver(files);
    expect(await stepCase.attachFile(PDF)).toBe('file-1');
    expect(await stepCase.openFile('file-0')).toBe(OPENED);
    expect(files.open).toHaveBeenCalledWith('file-0');
    expect(collector.close().posts).toEqual([{ kind: 'file', fileId: 'file-1', name: 'invoice.pdf' }]);
  });

  it('still posts texts when the platform gave it no route for files', async () => {
    const { stepCase, collector } = caseOver(null);
    await expect(stepCase.attachFile(PDF)).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(stepCase.openFile('file-1')).rejects.toBeInstanceOf(WaldeSystemError);
    stepCase.comment('one');
    expect(collector.close().posts).toHaveLength(1);
  });
});

describe('LogOnlyCase', () => {
  const caseOver = (): { logOnly: LogOnlyCase; logger: RecordingTaskLogger } => {
    const logger = new RecordingTaskLogger();
    return { logOnly: new LogOnlyCase({ collector: new CasePostCollector(logger), logger }), logger };
  };
  const line = (logged: unknown): unknown => ['INFO', 'Case post, only logged: this run has no case', { post: logged }];

  it('writes one line for each post', () => {
    const { logOnly, logger } = caseOver();
    post(logOnly);
    expect(linesOf(logger)).toEqual(POSTS.map(line));
  });

  it('applies the rules of a step', () => {
    const { logOnly, logger } = caseOver();
    postNonsense(logOnly);
    expect(linesOf(logger)).toHaveLength(5);
    expect(linesOf(logger)).toEqual(Array.from({ length: 5 }, () => ['WARN', 'Case post dropped', expect.any(Object)]));
  });

  it('answers an id for a file, and logs its facts without its contents', async () => {
    const { logOnly, logger } = caseOver();
    expect(await logOnly.attachFile(PDF)).toMatch(/^[0-9a-f]{32}$/);
    expect(linesOf(logger)).toEqual([line({ kind: 'file', name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 3 })]);
    await expect(logOnly.attachFile({ ...PDF, name: '' })).rejects.toMatchObject({ reason: 'invalid-file' });
  });

  it('has no file to open', async () => {
    await expect(caseOver().logOnly.openFile('file-1')).rejects.toThrow(
      new WaldeUsageError('This run has no case, so there is no file to open. Pass the contents in the input, or run the task as a workflow step.'),
    );
  });
});
