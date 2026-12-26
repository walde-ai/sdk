import type { WaldeCaseCapability } from './case-grant';

/** What each operation of `this.cloud().cases()` needs. The types of a handler and the check before a request both read it. */
export const CASES_OPERATION_CAPABILITY = {
  list: 'read',
  categories: 'read',
  startExecution: 'runs',
} as const satisfies Readonly<Record<string, WaldeCaseCapability>>;

/** What each operation of `this.cloud().case(...)` needs. */
export const CASE_OPERATION_CAPABILITY = {
  get: 'read',
  events: 'read',
  files: 'read',
  openFile: 'read',
  comment: 'write',
  setTitle: 'write',
  setCategory: 'write',
  setTag: 'write',
  removeTag: 'write',
  edit: 'write',
  attachFile: 'write',
  assign: 'manage',
  setStatus: 'manage',
  resolveAs: 'manage',
  reopen: 'manage',
  startExecution: 'runs',
  pauseExecution: 'runs',
  resumeExecution: 'runs',
  cancelExecution: 'runs',
  delete: 'delete',
} as const satisfies Readonly<Record<string, WaldeCaseCapability>>;

export type WaldeCasesOperationCapability = typeof CASES_OPERATION_CAPABILITY;
export type WaldeCaseOperationCapability = typeof CASE_OPERATION_CAPABILITY;
