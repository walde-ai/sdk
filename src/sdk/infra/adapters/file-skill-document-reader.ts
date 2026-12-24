import { readFileSync } from 'fs';

import type { ISkillDocumentReader } from '@/sdk/domain/ports/out/skill-document-reader';

const MISSING_FILE_CODES: readonly unknown[] = ['ENOENT', 'ENOTDIR'];

/**
 * Reads a `SKILL.md` from the disk: in the push's child process, and under
 * `walde dev`. It is synchronous because the generated descriptor entry is.
 */
export class FileSkillDocumentReader implements ISkillDocumentReader {
  read(documentPath: string): string | null {
    try {
      return readFileSync(documentPath, 'utf8');
    } catch (error) {
      if (MISSING_FILE_CODES.includes((error as { code?: unknown }).code)) {
        return null;
      }
      throw error;
    }
  }
}
