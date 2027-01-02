import { Future, type Result, err } from '@/std';
import type { ScaffoldWhatsAppTemplate, ScaffoldedWhatsAppTemplate } from '@/sdk/domain/interactors/workspace/scaffold-whatsapp-template';

export interface WhatsAppTemplateWorkspaceParams {
  /** The template's name, `order-ready`. */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/** Navigation future of `MakeWaldeWorkspace().whatsappTemplate({ name, path })`: `.scaffold()` writes the class. */
export class WhatsAppTemplateWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldWhatsAppTemplate,
    private readonly params: WhatsAppTemplateWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldWhatsAppTemplateFuture {
    return new ScaffoldWhatsAppTemplateFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .whatsappTemplate({ name, path }).scaffold().resolve() to scaffold a WhatsApp template.');
  }
}

/** Terminal future of the scaffold: what was written, or the refusal's sentence. */
export class ScaffoldWhatsAppTemplateFuture extends Future<ScaffoldedWhatsAppTemplate, never> {
  constructor(
    private readonly interactor: ScaffoldWhatsAppTemplate,
    private readonly params: WhatsAppTemplateWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedWhatsAppTemplate, string>> {
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}
