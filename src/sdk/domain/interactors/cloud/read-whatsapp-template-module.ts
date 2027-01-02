import { cloudFileError, cloudFileLoadError, nameOfClassFile, readClassOfFile } from '@/sdk/domain/entities/cloud-class-file';
import { type WaldeWhatsAppTemplateClass, isWaldeWhatsAppTemplateClass } from '@/sdk/domain/entities/whatsapp-template';
import { pascalToKebab } from '@/sdk/domain/entities/resource-names';
import { problemOfWhatsAppTemplate } from '@/sdk/domain/entities/whatsapp-template-rules';
import type { CloudWhatsAppTemplateDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/** A project may have kept helpers in this directory before Walde read it. */
const DIRECTORY_RULE = 'Walde reads every .ts file directly in dev/cloud/src/templates as a WhatsApp template; put other files in another folder.';

function loadModule(load: () => object, filePath: string): object {
  try {
    return load();
  } catch (error) {
    throw cloudFileLoadError(filePath, error);
  }
}

/** The entries of a member that maps names to texts, in the order of the class. */
function readTexts(templateClass: WaldeWhatsAppTemplateClass, member: 'variables' | 'body', filePath: string): readonly (readonly [string, string])[] {
  const value: unknown = templateClass[member];
  if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.values(value).some((text) => typeof text !== 'string')) {
    const example = member === 'variables' ? "{ name: 'Giulia' }, or {} without variables" : "{ en: 'Hi {{name}}, your order is ready.' }";
    throw cloudFileError(filePath, `The template "${templateClass.name}" must declare "static readonly ${member}" as an object of texts, such as ${example}.`);
  }
  return Object.entries(value as Readonly<Record<string, string>>);
}

/**
 * The WhatsApp template that a file of `dev/cloud/src/templates` declares.
 * The push's generated descriptor entry calls it for every file of the
 * directory inside the child process, and `walde dev` before it listens.
 */
export function readWhatsAppTemplateModule(load: () => object, filePath: string): CloudWhatsAppTemplateDescriptor {
  const templateClass = readClassOfFile({
    moduleNamespace: loadModule(load, filePath), filePath, baseClassName: 'WaldeWhatsAppTemplate', isClass: isWaldeWhatsAppTemplateClass,
    directoryRule: DIRECTORY_RULE,
  });
  const name = nameOfClassFile(filePath);
  // A send knows the class alone.
  if (pascalToKebab(templateClass.name) !== name) {
    throw cloudFileError(filePath, `The template name "${name}" cannot be read back from the class name "${templateClass.name}". Start each part between dashes with a letter.`);
  }
  const content = {
    category: templateClass.category,
    variables: readTexts(templateClass, 'variables', filePath).map(([name, example]) => ({ name, example })),
    bodies: readTexts(templateClass, 'body', filePath).map(([language, body]) => ({ language, body })),
  };
  const problem = problemOfWhatsAppTemplate(content);
  if (problem !== null) {
    throw cloudFileError(filePath, `The template "${templateClass.name}" ${problem}.`);
  }
  return { name, ...content };
}
