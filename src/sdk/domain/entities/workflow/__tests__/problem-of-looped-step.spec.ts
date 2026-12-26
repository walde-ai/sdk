import { describe, expect, it } from 'vitest';

import { problemOfLoopedStep } from '../problem-of-looped-step';

describe('problemOfLoopedStep', () => {
  it.each(['task', 'agent'] as const)('lets a loop run a step of the kind "%s"', (kind) => {
    expect(problemOfLoopedStep({ key: 'review', kind, hasConversation: false, work: 'task "review"' })).toBeNull();
  });

  it('refuses an agent that talks with a person, and says what to do', () => {
    expect(problemOfLoopedStep({ key: 'ask', kind: 'agent', hasConversation: true, work: 'agent step "ask-owner"' })).toBe(
      'The step "ask" runs the agent step "ask-owner" in forEach, which accepts tasks and agents that talk with nobody. This agent talks with a person: ask about the whole list in one step.',
    );
  });

  it.each(['callback', 'human'] as const)('refuses a %s step, which waits for an answer', (kind) => {
    expect(problemOfLoopedStep({ key: 'pay', kind, hasConversation: false, work: `${kind} step "approve"` })).toBe(
      `The step "pay" runs the ${kind} step "approve" in forEach, which accepts tasks and agents that talk with nobody.`,
    );
  });
});
