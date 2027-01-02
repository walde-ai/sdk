import { describe, expect, it } from 'vitest';

import { EMPTY_CLOUD_DEPLOY_CHANGES, cloudDeployChangesFromWire, renderCloudDeployChanges } from '@/sdk/domain/entities/cloud-deploy-changes';

describe('renderCloudDeployChanges', () => {
  it('joins the non-zero counts of tasks, stores and user pools in that order', () => {
    expect(renderCloudDeployChanges({
      ...EMPTY_CLOUD_DEPLOY_CHANGES,
      tasksDeployed: 4, storesCreated: 1, userPoolsUpdated: 1, authorizersUpdated: 1,
    })).toBe('4 tasks deployed · 1 store created · 1 user pool updated');
  });

  it('uses the singular for 1 and names every count', () => {
    expect(renderCloudDeployChanges({
      tasksDeployed: 1, tasksDeleted: 2, storesCreated: 3, storesUpdated: 1, storesDeleted: 1,
      fileStoresCreated: 1, fileStoresUpdated: 2, fileStoresDeleted: 1,
      connectorsCreated: 1, connectorsUpdated: 2, connectorsDeleted: 1,
      agentsDeployed: 1, agentsDeleted: 2,
      feedsCreated: 2, feedsDeleted: 1,
      userPoolsCreated: 1, userPoolsUpdated: 2, userPoolsDeleted: 1,
      workflowsPublished: 1, workflowsRetired: 2,
      caseCategoriesAdded: 1, caseCategoriesRemoved: 3, whatsappTemplatesSubmitted: 1,
      authorizersCreated: 5, authorizersUpdated: 5, authorizersDeleted: 5,
    })).toBe('1 task deployed · 2 tasks deleted · 3 stores created · 1 store updated · 1 store deleted · 1 file store created · 2 file stores updated · 1 file store deleted · 1 connector created · 2 connectors updated · 1 connector deleted · 1 agent deployed · 2 agents deleted · 2 feeds created · 1 feed deleted · 1 user pool created · 2 user pools updated · 1 user pool deleted · 1 workflow published · 2 workflows retired · 1 case category added · 3 case categories removed · 1 WhatsApp template sent to Meta for review');
  });

  it('answers no resource changes when all are zero, whatever the authorizers', () => {
    expect(renderCloudDeployChanges(EMPTY_CLOUD_DEPLOY_CHANGES)).toBe('no resource changes');
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, authorizersCreated: 2 })).toBe('no resource changes');
  });

  it('places the feed counts after the file stores and before the user pools', () => {
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, tasksDeployed: 4, fileStoresCreated: 1, feedsCreated: 1, userPoolsCreated: 1 }))
      .toBe('4 tasks deployed · 1 file store created · 1 feed created · 1 user pool created');
  });

  it('places the file store counts after the stores, and the connector counts between them and the user pools', () => {
    expect(renderCloudDeployChanges({
      ...EMPTY_CLOUD_DEPLOY_CHANGES,
      storesCreated: 1, fileStoresCreated: 2, connectorsCreated: 2, userPoolsCreated: 1,
    })).toBe('1 store created · 2 file stores created · 2 connectors created · 1 user pool created');
  });

  it('places the workflow counts after the user pools', () => {
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, tasksDeployed: 4, workflowsPublished: 2, workflowsRetired: 1, userPoolsCreated: 1 }))
      .toBe('4 tasks deployed · 1 user pool created · 2 workflows published · 1 workflow retired');
  });

  it('places the case category counts after the workflows', () => {
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, tasksDeployed: 4, workflowsPublished: 1, caseCategoriesAdded: 4 }))
      .toBe('4 tasks deployed · 1 workflow published · 4 case categories added');
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, caseCategoriesRemoved: 1 })).toBe('1 case category removed');
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, whatsappTemplatesSubmitted: 3 })).toBe('3 WhatsApp templates sent to Meta for review');
  });

  it('reads a wire count that is missing or not a non-negative decimal as 0', () => {
    expect(cloudDeployChangesFromWire({ tasksDeployed: 3, fileStoresCreated: '2', fileStoresUpdated: '2.5', fileStoresDeleted: null }))
      .toEqual({ ...EMPTY_CLOUD_DEPLOY_CHANGES, tasksDeployed: 3, fileStoresCreated: 2 });
  });

  it('keeps the empty constant frozen', () => {
    expect(Object.isFrozen(EMPTY_CLOUD_DEPLOY_CHANGES)).toBe(true);
  });
});
