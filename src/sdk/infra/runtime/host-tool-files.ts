import type { AgentBundleFileAnswerV1, AgentBundleFilesV1 } from '@/sdk/contracts/agent-bundle/v1/agent-bundle-v1';
import type { NewWaldeToolFile, WaldeToolFile, WaldeToolFiles } from '@/sdk/domain/entities/tool-files';
import { WaldeToolError } from '@/sdk/domain/errors';

import { toolFileBytesOf } from './tool-file-bytes';

/** The files of a run, through the host that runs the agent. */
export class HostToolFiles implements WaldeToolFiles {
  readonly #host: AgentBundleFilesV1 | undefined;

  /** @param host undefined on a host from before the files */
  constructor(host: AgentBundleFilesV1 | undefined) {
    this.#host = host;
  }

  async open(id: string): Promise<WaldeToolFile> {
    return answerOf(await this.host().open(id));
  }

  async add({ body, contentType, name }: NewWaldeToolFile): Promise<{ readonly id: string }> {
    return answerOf(await this.host().add({ name, contentType, bytes: toolFileBytesOf(body) }));
  }

  private host(): AgentBundleFilesV1 {
    if (this.#host === undefined) {
      throw new Error('The version of Walde that runs this agent gives its tools no files.');
    }
    return this.#host;
  }
}

function answerOf<TAnswer>(answered: AgentBundleFileAnswerV1<TAnswer>): TAnswer {
  if (answered.kind === 'refused') {
    throw new WaldeToolError(answered.text);
  }
  return answered.answer;
}
