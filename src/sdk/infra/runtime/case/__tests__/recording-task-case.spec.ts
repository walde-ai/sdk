import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeTask } from '@/sdk/domain/entities/task';
import type { WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeUsageError } from '@/sdk/domain/errors';

import { invokeTask, simulateSchedule, simulateWorkflowStep } from '../../task-testing';

const PDF = { name: 'invoice.pdf', contentType: 'application/pdf', body: 'one' };

interface Stock {
  readonly sku: string;
  readonly fileId?: string;
}

class CheckStock extends WaldeTask<Stock, { opened: string }, WorkflowStepTriggerSource> {
  readonly inputSchema = z.object({ sku: z.string(), fileId: z.string().optional() });
  readonly outputSchema = z.object({ opened: z.string() });

  async handler({ sku, fileId }: Stock): Promise<{ opened: string }> {
    const { case: taskCase } = this.context;
    taskCase.setCategory('orders/new/out-of-stock');
    taskCase.setTag('sku', sku);
    taskCase.comment(`No stock for ${sku}`, { kind: 'problem' });
    taskCase.setTitle('');
    await taskCase.attachFile(PDF);
    return { opened: fileId === undefined ? '' : new TextDecoder().decode((await taskCase.openFile(fileId)).body) };
  }
}

const POSTS = [
  { kind: 'category', category: 'orders/new/out-of-stock' },
  { kind: 'tag', key: 'sku', value: '4711' },
  { kind: 'comment', commentKind: 'problem', text: 'No stock for 4711' },
];
const step = () => simulateWorkflowStep({ input: { sku: '4711' }, step: 'checkStock' });

describe('the case of a simulated step', () => {
  it('records what the task posts, and what is dropped', async () => {
    const simulated = step();
    expect(await invokeTask(new CheckStock(), simulated)).toMatchObject({ kind: 'succeeded' });
    expect(simulated.context.case.posts).toEqual([...POSTS, { kind: 'file', fileId: expect.stringMatching(/^[0-9a-f]{32}$/), name: 'invoice.pdf' }]);
    expect(simulated.context.case.dropped).toEqual([{ kind: 'title', code: 'case/invalid-title', message: expect.any(String) }]);
  });

  it('opens a file that a test put on the case', async () => {
    const simulated = step();
    const fileId = simulated.context.case.addFile({ name: 'order.txt', contentType: 'text/plain', body: 'an order' });
    expect(await invokeTask(new CheckStock(), { ...simulated, input: { sku: '4711', fileId } })).toMatchObject({ output: { opened: 'an order' } });
    expect(await simulated.context.case.openFile(fileId)).toMatchObject({ id: fileId, name: 'order.txt', contentType: 'text/plain', sizeBytes: 8 });
    expect(() => simulated.context.case.addFile({ ...PDF, name: '' })).toThrow(expect.objectContaining({ reason: 'invalid-file' }));
  });

  it('does not open what the attempt itself attached, and does after it', async () => {
    const simulated = step();
    class OpensItsOwn extends CheckStock {
      override async handler(): Promise<{ opened: string }> {
        const { name } = await this.context.case.openFile(await this.context.case.attachFile(PDF));
        return { opened: name };
      }
    }
    expect(await invokeTask(new OpensItsOwn(), simulated)).toMatchObject({ kind: 'failed', error: { reason: 'file-not-found' } });
    // The file is on the case since the first attempt ended, so the second neither uploads nor posts it.
    expect(await invokeTask(new OpensItsOwn(), simulated)).toMatchObject({ kind: 'succeeded', output: { opened: 'invoice.pdf' } });
    expect(simulated.context.case.posts).toHaveLength(1);
  });

  it('gives a second run its own places', async () => {
    const simulated = step();
    class PostsMuch extends CheckStock {
      override async handler({ sku }: Stock): Promise<{ opened: string }> {
        for (let count = 0; count < 20; count += 1) {
          this.context.case.comment(`${sku} ${count}`);
        }
        return { opened: '' };
      }
    }
    await invokeTask(new PostsMuch(), simulated);
    await invokeTask(new PostsMuch(), simulated);
    expect(simulated.context.case.posts).toHaveLength(40);
    expect(simulated.context.case.dropped).toEqual([]);
  });

  it('takes the posts of a handler that a test calls itself', async () => {
    const { context } = step();
    context.case.setTitle('Order 7');
    context.case.setCategory('orders/new');
    context.case.setTag('sku', '4711');
    context.case.comment('one');
    expect(await context.case.attachFile(PDF)).toMatch(/^[0-9a-f]{32}$/);
    expect(context.case.posts.map(({ kind }) => kind)).toEqual(['title', 'category', 'tag', 'comment', 'file']);
  });
});

describe('the case of a simulated task outside a workflow', () => {
  it('writes each post to the log, and opens no file', async () => {
    const { context } = simulateSchedule({ triggerId: 'nightly' });
    context.case.comment('one');
    expect(context.logger.entries('INFO')).toMatchObject([{ message: 'Case post, only logged: this run has no case', fields: { post: { text: 'one' } } }]);
    expect(context.case.posts).toHaveLength(1);
    await expect(context.case.openFile(context.case.addFile(PDF))).rejects.toBeInstanceOf(WaldeUsageError);
  });
});
