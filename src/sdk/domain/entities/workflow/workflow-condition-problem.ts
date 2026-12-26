import type { WorkflowConditionFinding } from './workflow-state-recorder';

/** How a message names a condition and what declares the fields that the condition reads. */
export interface WorkflowConditionSubject {
  /** The start of a sentence, as `A condition of the step "<key>"`. */
  readonly condition: string;
  readonly declaredBy: 'the state' | 'the output';
}

/** What a finding of the recorder means for the author, as a message. */
export function workflowConditionProblem({ condition, declaredBy }: WorkflowConditionSubject, finding: WorkflowConditionFinding): string {
  switch (finding.kind) {
    case 'returned':
      return `${condition} returned ${finding.type}; return a comparison such as s.<field>.equals(...).`;
    case 'dropped':
      return `${condition} records a comparison it does not use. Combine comparisons with .and(...) and .or(...), not with && and ||.`;
    case 'field':
      return `${condition} reads "${finding.path}", which ${declaredBy} does not declare.`;
    case 'method':
      return `${condition} uses ${finding.method} on "${finding.path}", which is ${finding.type}.`;
    case 'value':
      return `${condition} compares "${finding.path}" with ${finding.value}; ${declaredBy} declares it as ${finding.type}.`;
  }
}
