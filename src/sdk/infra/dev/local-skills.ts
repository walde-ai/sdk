import { type FSWatcher, existsSync, watch } from 'fs';
import path from 'path';

import type { SkillDefinition } from '@/sdk/domain/entities/skill-definition';
import { type NamedToolClass, SkillDefinitionReader } from '@/sdk/domain/entities/skill-definition-reader';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { ReadSkillsModule, checkSkillFolders } from '@/sdk/domain/interactors/cloud/read-skills-module';
import { listSkillFiles, listSkillFolders } from '@/sdk/infra/adapters/cloud-source-files';
import { FileSkillDocumentReader } from '@/sdk/infra/adapters/file-skill-document-reader';

import { importCloudModule } from './import-cloud-module';

/** How long the directory must be quiet before it is read again: one save is several events. */
const QUIET_MS = 100;

export interface LocalSkillsParams {
  /** `dev/cloud/src/skills`, existing or not. */
  readonly skillsDirectory: string;
  readonly projectTools: readonly NamedToolClass[];
  readonly displayPath: (filePath: string) => string;
}

/** What one reading of the skills prints, and the whole of what was read, to tell a change. */
interface SkillsReading {
  readonly content: string;
  readonly lines: readonly string[];
  readonly warnings: readonly string[];
  readonly skills: readonly SkillDefinition[];
  /** The broken rule; null when every skill is sound. */
  readonly refusal: string | null;
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * The skills of a project under `walde dev`, checked with the push's rules.
 *
 * A `SKILL.md` is imported by no module, so the watch that restarts the dev
 * server on a change of the code never sees it. This class watches the
 * skills itself and reads them again on a change. A broken skill stops the
 * start, as any broken rule does, and the start goes on by itself once the
 * file is corrected.
 */
export class LocalSkills {
  private readonly reader = new ReadSkillsModule(new SkillDefinitionReader(), new FileSkillDocumentReader());
  private watcher: FSWatcher | null = null;
  private quietTimer: NodeJS.Timeout | null = null;
  private sound: readonly SkillDefinition[] = [];
  private lastContent: string | null = null;
  private reading: Promise<void> = Promise.resolve();
  private settleStart: ((sound: boolean) => void) | null = null;

  constructor(private readonly params: LocalSkillsParams) {}

  /** Checks the skills, prints one line for each, and keeps watching. It answers true once every skill is sound, and false on `stop()`. */
  async start(): Promise<boolean> {
    const sound = new Promise<boolean>((resolve) => {
      this.settleStart = resolve;
    });
    this.watch();
    this.readAgain();
    return await sound;
  }

  /** The skills of the last sound reading. */
  definitions(): readonly SkillDefinition[] {
    return this.sound;
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.quietTimer !== null) {
      clearTimeout(this.quietTimer);
      this.quietTimer = null;
    }
    this.settle(false);
  }

  private settle(sound: boolean): void {
    this.settleStart?.(sound);
    this.settleStart = null;
  }

  /** Watches the source directory, because the skills directory may appear, or go, while the server runs. */
  private watch(): void {
    const sourceDirectory = path.dirname(this.params.skillsDirectory);
    if (!existsSync(sourceDirectory)) {
      return;
    }
    const skillsName = path.basename(this.params.skillsDirectory);
    this.watcher = watch(sourceDirectory, { recursive: true }, (_event, changed) => {
      if (changed !== null && changed.split(/[\\/]/)[0] !== skillsName) {
        return;
      }
      if (this.quietTimer !== null) {
        clearTimeout(this.quietTimer);
      }
      this.quietTimer = setTimeout(() => this.readAgain(), QUIET_MS);
    });
    this.watcher.on('error', (error) => {
      console.error(`The skills are not watched any more: ${error.message}. Restart walde dev to check them.`);
    });
  }

  /** One reading at a time, in the order of the changes. */
  private readAgain(): void {
    this.reading = this.reading.then(async () => {
      const reading = await this.read();
      if (reading.content !== this.lastContent) {
        this.lastContent = reading.content;
        this.print(reading);
      }
      if (reading.refusal === null) {
        this.sound = reading.skills;
        this.settle(true);
      }
    });
  }

  private print(reading: SkillsReading): void {
    reading.warnings.forEach((warning) => console.warn(warning));
    if (reading.refusal !== null) {
      console.error(reading.refusal);
      return;
    }
    reading.lines.forEach((line) => console.log(line));
  }

  private async read(): Promise<SkillsReading> {
    try {
      const filePaths = await listSkillFiles(this.params.skillsDirectory);
      const warnings = checkSkillFolders(filePaths, await listSkillFolders(this.params.skillsDirectory));
      const skills: SkillDefinition[] = [];
      for (const filePath of filePaths) {
        skills.push(this.reader.execute(await importCloudModule(filePath), filePath, this.params.projectTools));
      }
      return {
        content: JSON.stringify([skills, warnings]),
        lines: skills.map((skill, index) => this.describe(skill, filePaths[index])),
        warnings,
        skills,
        refusal: null,
      };
    } catch (error) {
      const refusal = error instanceof Error ? error.message : String(error);
      // The error of a file names it already.
      const reported = error instanceof WaldeConfigurationError ? refusal : `The skills cannot be read: ${refusal}`;
      return { content: reported, lines: [], warnings: [], skills: [], refusal: reported };
    }
  }

  private describe(skill: SkillDefinition, filePath: string): string {
    return `Local skill: ${skill.name}  ${counted(skill.toolNames.length, 'tool')}, ${counted(skill.files.length, 'file')}  ${this.params.displayPath(filePath)}`;
  }
}
