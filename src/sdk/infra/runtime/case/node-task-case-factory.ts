import { setTimeout as pause } from 'node:timers/promises';

import { HttpStepCaseFilesFactory } from '@/sdk/infra/adapters/cases/http-step-case-files';

import { createTaskCaseFactory } from './task-case-run';

/** The case of a deployed task: the files of a step go to the platform over HTTP. */
export const nodeTaskCaseFactory = createTaskCaseFactory(new HttpStepCaseFilesFactory({
  fetchImpl: async (input, init) => await fetch(input, init),
  pause: async (ms, signal) => await pause(ms, undefined, { signal }),
}));
