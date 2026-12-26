import { type CaseParams, caseAddressOf } from '@/sdk/domain/entities/case/case-address';
import type { StartedExecution } from '@/sdk/domain/entities/case/started-execution';
import { toCaseAdminError } from '@/sdk/infra/adapters/cases/to-case-admin-error';
import { NodeSiteFileTransfer } from '@/sdk/infra/adapters/files/node-site-file-transfer';
import type { LocalDevProject, LocalWorkflowsHttpClient } from '@/sdk/infra/adapters/local-workflows-http-client';
import { LOCAL_SITE_ID } from '@/sdk/infra/dev/local-notification-relay';
import { makeCaseChain } from '@/sdk/infra/factories/case-chain-factory';

import { CaseOperationFuture } from './case-operation-future';
import { type CaseChainDependencies, SiteCaseFuture } from './site-case-future';
import { SiteCasesFuture } from './site-cases-future';

/** The port `walde dev` serves on, 3001 unless the developer started it elsewhere. */
export interface LocalWorkflowsParams {
  readonly port?: number;
}

export interface LocalSkipParams {
  readonly case: CaseParams;
  /** Whether a step that waits for somebody may be taken to its time limit, at which it fails. */
  readonly timeout: boolean;
}

/** The time to which the clock of the case moved, and the step whose wait ended there. */
export interface LocalWaitSkipped {
  readonly skippedTo: string;
  readonly step: string;
}

export interface LocalAnswerFile {
  readonly name: string;
  readonly contentType: string;
  readonly contents: Uint8Array;
}

export interface LocalAnswerParams {
  readonly case: CaseParams;
  readonly text: string;
  readonly files: readonly LocalAnswerFile[];
}

/** The step that was answered, and as whom. */
export interface LocalAnswerGiven {
  readonly step: string;
  readonly person: string;
}

export interface LocalTriggerStartParams {
  readonly workflow: string;
  readonly triggerId: string;
  /** For a WhatsApp command, the fields of the message that matter to the test; null for a schedule. */
  readonly data: Readonly<Record<string, unknown>> | null;
}

const API_VERSION = '2026-12-23';
const CASES_PATH = '/_walde/dev/cases';

/** The workflows and cases of the running `walde dev`. Never mediated, and never those of a deployed site. */
export class LocalWorkflowsFuture {
  private readonly chain: CaseChainDependencies;

  constructor(private readonly client: LocalWorkflowsHttpClient) {
    this.chain = makeCaseChain({ apiClient: client, disk: new NodeSiteFileTransfer(), casesPathOf: () => CASES_PATH });
  }

  /** Which project the server serves. */
  project(): CaseOperationFuture<LocalDevProject> {
    return new CaseOperationFuture(() => this.client.project());
  }

  cases(): SiteCasesFuture {
    return new SiteCasesFuture(this.chain.repository, LOCAL_SITE_ID);
  }

  case(params: CaseParams): SiteCaseFuture {
    return new SiteCaseFuture({ ...this.chain, address: caseAddressOf(LOCAL_SITE_ID, params) });
  }

  /** Moves the clock of a case to the end of its wait. */
  skip({ case: params, timeout }: LocalSkipParams): CaseOperationFuture<LocalWaitSkipped> {
    return new CaseOperationFuture(() => this.post(`${pathOf(params)}/skip`, { apiVersion: API_VERSION, timeout }));
  }

  /** Answers the question of a human step, or an agent step, in place of the person or the agent. */
  answer({ case: params, text, files }: LocalAnswerParams): CaseOperationFuture<LocalAnswerGiven> {
    const body = { apiVersion: API_VERSION, text, files: files.map(({ name, contentType, contents }) => ({ name, contentType, base64: Buffer.from(contents).toString('base64') })) };
    return new CaseOperationFuture(() => this.post(`${pathOf(params)}/answer`, body));
  }

  /** Starts a run as a schedule or a WhatsApp command would. */
  startFromTrigger({ workflow, triggerId, data }: LocalTriggerStartParams): CaseOperationFuture<StartedExecution> {
    return new CaseOperationFuture(() => this.post(`/_walde/dev/workflows/${encodeURIComponent(workflow)}/triggers/${encodeURIComponent(triggerId)}`, { apiVersion: API_VERSION, data }));
  }

  /** The refusals of these routes are those of the case API. */
  private async post<T>(path: string, body: object): Promise<T> {
    try {
      return await this.client.post<T>(path, body);
    } catch (error) {
      throw toCaseAdminError(error);
    }
  }
}

function pathOf(params: CaseParams): string {
  return `${CASES_PATH}/${encodeURIComponent(caseAddressOf(LOCAL_SITE_ID, params).case)}`;
}
