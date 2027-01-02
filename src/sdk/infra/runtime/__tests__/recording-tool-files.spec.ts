import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { NewWaldeToolFile } from '@/sdk/domain/entities/tool-files';
import { WaldeTool } from '@/sdk/domain/entities/tool';

import { RecordingToolFiles } from '../recording-tool-files';
import { invokeTool } from '../tool-testing';

const SHEET: NewWaldeToolFile = { name: 'sheet.csv', contentType: 'text/csv', body: 'a,b' };

class CopySheet extends WaldeTool<{ id: string }, unknown> {
  readonly description = 'Copies a sheet.';
  readonly inputSchema = z.object({ id: z.string() });
  readonly outputSchema = z.object({ id: z.string() });

  async handler({ id }: { id: string }): Promise<unknown> {
    const { bytes, contentType, name } = await this.context.files.open(id);
    return await this.context.files.add({ name: `copy of ${name}`, contentType, body: bytes });
  }
}

describe('RecordingToolFiles', () => {
  it('lets a tool open what the test put there, and the test read what the tool added', async () => {
    const files = new RecordingToolFiles();
    const outcome = await invokeTool(new CopySheet(), { input: { id: files.put(SHEET) }, files });

    expect(files.added).toEqual([{ id: expect.any(String), name: 'copy of sheet.csv', contentType: 'text/csv', bytes: new TextEncoder().encode('a,b') }]);
    expect(outcome).toMatchObject({ kind: 'succeeded', output: { id: files.added[0]!.id } });
    expect(await files.open(files.added[0]!.id)).toMatchObject({ name: 'copy of sheet.csv' });
  });

  it('is empty in a test that names none, and the model reads that the id is wrong', async () => {
    expect(await invokeTool(new CopySheet(), { input: { id: 'file-1' } })).toMatchObject({ kind: 'failed', shownToModel: 'You have no file with this id. list_files names those that you can open.' });
  });

  it.each([
    ['no contents', { ...SHEET, body: '' }, 'A file that a tool adds has 1 byte to 20 MiB.'],
    ['more than 20 MiB', { ...SHEET, body: new Uint8Array(20 * 1024 * 1024 + 1) }, 'A file that a tool adds has 1 byte to 20 MiB.'],
    ['a path as its name', { ...SHEET, name: '../sheet.csv' }, 'A file name is 1 to 255 bytes long and has no "/", "\\" or control character.'],
    ['no content type', { ...SHEET, contentType: 'csv' }, '"csv" is not a content type. Send one such as application/pdf.'],
  ])('refuses a file with %s, as the platform does', async (_, file, reason) => {
    const files = new RecordingToolFiles();
    await expect(files.add(file)).rejects.toMatchObject({ name: 'WaldeToolError', message: reason });
    expect(files.added).toEqual([]);
  });

  it('takes 20 files of a run', async () => {
    const files = new RecordingToolFiles();
    for (let count = 0; count < 20; count += 1) {
      await files.add({ ...SHEET, contentType: 'Text/CSV; charset=utf-8' });
    }
    await expect(files.add(SHEET)).rejects.toThrow('at most 20 files');
    expect(files.added.at(-1)).toMatchObject({ contentType: 'text/csv' });
  });
});
