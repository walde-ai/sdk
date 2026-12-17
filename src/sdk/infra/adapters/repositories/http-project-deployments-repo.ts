import type { ProjectChange, ProjectChangesPage } from '@/sdk/domain/entities/project-change';
import type { StageDeployment, StageDeploymentsPage } from '@/sdk/domain/entities/stage-deployment';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a deploy history call on a platform without the routes. */
export const DEPLOY_HISTORY_UNSUPPORTED_MESSAGE = 'This platform version has no deploy history.';

/**
 * {@link ProjectDeploymentsRepository} over the Walde API. A 404 that carries
 * no response envelope is the API Gateway's answer to an unknown route, so it
 * becomes a configuration error; every enveloped error propagates with the
 * platform's `deploy/...` message.
 */
export class HttpProjectDeploymentsRepository implements ProjectDeploymentsRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async listChanges(input: { projectId: string; limit: number; before?: string }): Promise<ProjectChangesPage> {
    const query = this.query({ limit: String(input.limit), before: input.before });
    return await this.call(input.projectId, () =>
      this.backend.get<ProjectChangesPage>(`${this.projectPath(input.projectId)}/changes${query}`));
  }

  async getChange(input: { projectId: string; changeId: string }): Promise<ProjectChange> {
    const response = await this.call(input.projectId, () =>
      this.backend.get<{ change: ProjectChange }>(
        `${this.projectPath(input.projectId)}/changes/${encodeURIComponent(input.changeId)}`,
      ));
    return response.change;
  }

  async startDeployment(input: { projectId: string; stageName: string; changeId: string }): Promise<StageDeployment> {
    const response = await this.call(input.projectId, () =>
      this.backend.post<{ deployment: StageDeployment }>(
        `${this.stagePath(input.projectId, input.stageName)}/deployments`,
        { changeId: input.changeId },
      ));
    return response.deployment;
  }

  async listDeployments(input: { projectId: string; stageName: string; limit: number; before?: string }): Promise<StageDeploymentsPage> {
    const query = this.query({ limit: String(input.limit), before: input.before });
    return await this.call(input.projectId, () =>
      this.backend.get<StageDeploymentsPage>(`${this.stagePath(input.projectId, input.stageName)}/deployments${query}`));
  }

  async getDeployment(input: { projectId: string; stageName: string; deploymentId: string }): Promise<StageDeployment> {
    const response = await this.call(input.projectId, () =>
      this.backend.get<{ deployment: StageDeployment }>(
        `${this.stagePath(input.projectId, input.stageName)}/deployments/${encodeURIComponent(input.deploymentId)}`,
      ));
    return response.deployment;
  }

  async getLiveDeployment(input: { projectId: string; stageName: string }): Promise<StageDeployment> {
    const response = await this.call(input.projectId, () =>
      this.backend.get<{ deployment: StageDeployment }>(`${this.stagePath(input.projectId, input.stageName)}/live`));
    return response.deployment;
  }

  private projectPath(projectId: string): string {
    return `/v1/projects/${encodeURIComponent(projectId)}`;
  }

  private stagePath(projectId: string, stageName: string): string {
    return `${this.projectPath(projectId)}/stages/${encodeURIComponent(stageName)}`;
  }

  private query(params: Record<string, string | undefined>): string {
    const pairs = Object.entries(params)
      .filter((entry): entry is [string, string] => entry[1] !== undefined)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
    return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
  }

  private async call<T>(projectId: string, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) {
        throw new WaldeConfigurationError(DEPLOY_HISTORY_UNSUPPORTED_MESSAGE, { projectId });
      }
      throw error;
    }
  }
}
