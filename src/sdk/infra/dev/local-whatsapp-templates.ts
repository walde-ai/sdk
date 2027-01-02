import { readWhatsAppTemplateModule } from '@/sdk/domain/interactors/cloud/read-whatsapp-template-module';
import type { CloudWhatsAppTemplateDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { listWhatsAppTemplateFiles } from '@/sdk/infra/adapters/cloud-source-files';

import { loadProjectModule } from './load-project-module';

/**
 * The WhatsApp templates of a project under `walde dev`: read as the push
 * reads them, so a file the push would refuse stops the start with the same
 * message.
 */
export class LocalWhatsAppTemplates {
  constructor(private readonly templatesDirectory: string) {}

  /** Reads every template and prints how many the project has; nothing without any. */
  async load(): Promise<readonly CloudWhatsAppTemplateDescriptor[]> {
    const templates: CloudWhatsAppTemplateDescriptor[] = [];
    for (const filePath of await listWhatsAppTemplateFiles(this.templatesDirectory)) {
      templates.push(readWhatsAppTemplateModule(await loadProjectModule(filePath), filePath));
    }
    if (templates.length > 0) {
      console.log(`Local WhatsApp templates: ${templates.length}`);
    }
    return templates;
  }
}
