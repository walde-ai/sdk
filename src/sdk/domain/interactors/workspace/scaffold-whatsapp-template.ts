import * as path from 'path';

import { type Result, err, ok } from '@/std';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

/** Where the WhatsApp templates of a project live, relative to its root. */
const TEMPLATES_RELATIVE_PATH = 'dev/cloud/src/templates';

export interface ScaffoldWhatsAppTemplateParams {
  /** The template's name, `order-ready`, which its file has. */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/** What the scaffold wrote: the file, relative to the project root, and the class it exports. */
export interface ScaffoldedWhatsAppTemplate {
  readonly fileName: string;
  readonly className: string;
}

/** Without a text, so that no push sends Meta one that nobody wrote. */
function buildTemplateFileContent(className: string): string {
  return [
    "import { WaldeWhatsAppTemplate } from '@walde.ai/sdk';",
    '',
    `export class ${className} extends WaldeWhatsAppTemplate {`,
    '  // UTILITY for what the customer asked for, such as an order. MARKETING for everything that promotes.',
    '  static readonly category = WaldeWhatsAppTemplate.UTILITY;',
    "  // Each variable with an example, which Meta's reviewers read.",
    "  static readonly variables = { name: 'Giulia' };",
    '  // One text per language. Every push sends the new ones to Meta for review:',
    "  //   en: 'Hi {{name}}, your order is ready.',",
    '  static readonly body = {};',
    '}',
    '',
  ].join('\n');
}

/** `ScaffoldWhatsAppTemplate` writes `dev/cloud/src/templates/<name>.ts`, and never over a file that exists. */
export class ScaffoldWhatsAppTemplate {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute({ name, targetPath }: ScaffoldWhatsAppTemplateParams): Promise<Result<ScaffoldedWhatsAppTemplate, string>> {
    // A send knows the class alone, so the name must come back from it.
    if (!RESOURCE_NAME_PATTERN.test(name) || !/^[a-z]/.test(name) || pascalToKebab(kebabToPascal(name)) !== name) {
      return err(`A template's name has 1 to 60 lowercase letters, digits and inner hyphens, and each part between hyphens starts with a letter (order-ready); received "${name}".`);
    }
    const className = kebabToPascal(name);
    const fileName = `${TEMPLATES_RELATIVE_PATH}/${name}.ts`;
    const filePath = path.join(targetPath, fileName);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`${fileName} already exists.`);
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildTemplateFileContent(className));
      return ok({ fileName, className });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the WhatsApp template');
    }
  }
}
