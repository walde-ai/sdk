import type { ProjectChange, ProjectChangesPage } from '@/sdk/domain/entities/project-change';
import type { StageDeployment, StageDeploymentsPage } from '@/sdk/domain/entities/stage-deployment';

/**
 * The deploy history of a project: its recorded changes and the deployments
 * of its stages. A platform without the routes throws `WaldeConfigurationError`.
 */
export interface ProjectDeploymentsRepository {
  /** `GET /v1/projects/{id}/changes`, newest first. */
  listChanges(input: { projectId: string; limit: number; before?: string }): Promise<ProjectChangesPage>;
  /** `GET /v1/projects/{id}/changes/{changeId}`: a change by 4 to 40 hexadecimal characters. */
  getChange(input: { projectId: string; changeId: string }): Promise<ProjectChange>;
  /** `POST /v1/projects/{id}/stages/{stage}/deployments`: starts a deployment of a recorded change. */
  startDeployment(input: { projectId: string; stageName: string; changeId: string }): Promise<StageDeployment>;
  /** `GET /v1/projects/{id}/stages/{stage}/deployments`, newest first. */
  listDeployments(input: { projectId: string; stageName: string; limit: number; before?: string }): Promise<StageDeploymentsPage>;
  /** `GET /v1/projects/{id}/stages/{stage}/deployments/{deploymentId}`. */
  getDeployment(input: { projectId: string; stageName: string; deploymentId: string }): Promise<StageDeployment>;
  /** `GET /v1/projects/{id}/stages/{stage}/live`: what the stage shows now. */
  getLiveDeployment(input: { projectId: string; stageName: string }): Promise<StageDeployment>;
}
