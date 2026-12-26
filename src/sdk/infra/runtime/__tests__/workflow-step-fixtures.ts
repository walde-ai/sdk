import type { StepInvocationV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import type { IStepPayloadTransport, StepOutputUpload, StoredStepInput } from '@/sdk/domain/ports/out/step-payload-transport';

export const STEP_EVENT_ID = '01JFSW3M8Q4T0V6X2Y9ZABCDEF.createOrder.7.0';

/** What the engine sends for one attempt, with a deadline that is still ahead. */
export function stepInvocation(overrides: Partial<StepInvocationV1> = {}): StepInvocationV1 {
  return {
    apiVersion: '2026-12-23',
    waldeInvocation: 'workflow-step',
    attemptId: `${STEP_EVENT_ID}.2`,
    eventId: STEP_EVENT_ID,
    task: { name: 'create-order', version: 3 },
    tenantId: 'tenant-1',
    siteId: 'site-1',
    executionId: '01JFSW3M8Q4T0V6X2Y9ZABCDEF',
    workflow: 'handle-order',
    workflowVersion: 7,
    case: { id: 'case-1', reference: 42 },
    step: 'createOrder',
    entry: 7,
    iteration: 0,
    attempt: 2,
    scheduledAt: '2026-12-24T10:00:00.000Z',
    deadline: new Date(Date.now() + 60_000).toISOString(),
    timeoutSeconds: null,
    callback: null,
    input: { kind: 'inline', value: { item: 'pizza' } },
    outputUpload: { url: 'https://storage.example/cases', fields: { policy: 'signed' }, keyPrefix: 'attempt-2/upload-', expiresAt: '2026-12-24T10:45:00.000Z' },
    ...overrides,
  };
}

/** Lambda's context, with 30 seconds left. */
export const LAMBDA_HOST: TaskHostContext = {
  functionName: 'site-1-create-order-v3',
  awsRequestId: 'req-1',
  logGroupName: '/walde/site-1',
  logStreamName: 'stream-1',
  getRemainingTimeInMillis: () => 30_000,
};

/** Storage in memory: it answers `stored` to a download and keeps every upload, or fails when told to. */
export class RecordingStepPayloads implements IStepPayloadTransport {
  readonly downloads: StoredStepInput[] = [];
  readonly uploads: StepOutputUpload[] = [];

  constructor(private readonly behaviour: { readonly stored?: string; readonly failure?: string } = {}) {}

  async download(input: StoredStepInput): Promise<string> {
    this.downloads.push(input);
    this.failIfAsked();
    return this.behaviour.stored ?? '{}';
  }

  async upload(input: StepOutputUpload): Promise<void> {
    this.failIfAsked();
    this.uploads.push(input);
  }

  private failIfAsked(): void {
    if (this.behaviour.failure !== undefined) {
      throw new Error(this.behaviour.failure);
    }
  }
}
