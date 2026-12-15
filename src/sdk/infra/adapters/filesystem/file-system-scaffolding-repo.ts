import * as fs from 'fs/promises';
import * as path from 'path';

import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/**
 * Implements IScaffoldingRepo using Node.js `fs/promises`.
 * Node-only — not exported from `src/browser.ts`.
 */
export class FileSystemScaffoldingRepo implements IScaffoldingRepo {
  async writeFile(filePath: string, content: string): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, 'utf8');
  }

  async readFile(filePath: string): Promise<string> {
    return fs.readFile(filePath, 'utf8');
  }

  async fileExists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async createDirectory(dirPath: string): Promise<void> {
    await fs.mkdir(dirPath, { recursive: true });
  }

  async listFiles(directoryPath: string): Promise<string[]> {
    const collected: string[] = [];
    await this.walkDirectory(directoryPath, collected);
    return collected.sort();
  }

  private async walkDirectory(directoryPath: string, collected: string[]): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(directoryPath, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) {
        return;
      }
      throw error;
    }

    for (const entry of entries) {
      const fullPath = path.join(directoryPath, entry.name);
      if (entry.isDirectory()) {
        await this.walkDirectory(fullPath, collected);
      } else if (entry.isFile()) {
        collected.push(fullPath);
      }
    }
  }
}
