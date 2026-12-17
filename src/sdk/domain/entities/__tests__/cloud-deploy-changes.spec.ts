import { describe, expect, it } from 'vitest';

import { EMPTY_CLOUD_DEPLOY_CHANGES, renderCloudDeployChanges } from '@/sdk/domain/entities/cloud-deploy-changes';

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
      userPoolsCreated: 1, userPoolsUpdated: 2, userPoolsDeleted: 1,
      authorizersCreated: 5, authorizersUpdated: 5, authorizersDeleted: 5,
    })).toBe('1 task deployed · 2 tasks deleted · 3 stores created · 1 store updated · 1 store deleted · 1 user pool created · 2 user pools updated · 1 user pool deleted');
  });

  it('answers no resource changes when all nine are zero, whatever the authorizers', () => {
    expect(renderCloudDeployChanges(EMPTY_CLOUD_DEPLOY_CHANGES)).toBe('no resource changes');
    expect(renderCloudDeployChanges({ ...EMPTY_CLOUD_DEPLOY_CHANGES, authorizersCreated: 2 })).toBe('no resource changes');
  });

  it('keeps the empty constant frozen', () => {
    expect(Object.isFrozen(EMPTY_CLOUD_DEPLOY_CHANGES)).toBe(true);
  });
});
