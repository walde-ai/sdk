import { describe, expect, it } from 'vitest';

import { RESERVED_AGENT_HANDLE, agentDisplayNameOf, agentHandleOf } from '../agent-handle';
import { MAX_AGENT_PROFILE_NAME_LENGTH, RESERVED_TASK_NAME_PREFIXES, chatTaskNameOf } from '../agent-task-name';

describe('agentHandleOf', () => {
  it.each([
    ['Support', 'support'],
    ['Order support', 'order-support'],
    ['  Città è bella!  ', 'citta-e-bella'],
    ['Ünïcode & Co. 24/7', 'unicode-co-24-7'],
    ['--a__b--', 'a-b'],
    ['***', ''],
    ['日本語', ''],
    ['Walde', RESERVED_AGENT_HANDLE],
    ['Wäldé', RESERVED_AGENT_HANDLE],
  ])('writes %j as %j', (name, handle) => {
    expect(agentHandleOf(name)).toBe(handle);
  });
});

describe('agentDisplayNameOf', () => {
  it('prefers the name of the chat', () => {
    expect(agentDisplayNameOf({ name: 'Order support' }, 'support')).toBe('Order support');
    expect(agentDisplayNameOf({ name: '' }, 'support')).toBe('support');
    expect(agentDisplayNameOf(null, 'support')).toBe('support');
  });
});

describe('the names of the tasks of agents', () => {
  it('derive from the profile and stay within the 60 characters of a task', () => {
    expect(chatTaskNameOf('support-chat')).toBe('walde-chat-support-chat');
    expect(chatTaskNameOf('a'.repeat(MAX_AGENT_PROFILE_NAME_LENGTH))).toHaveLength(60);
    expect(RESERVED_TASK_NAME_PREFIXES).toEqual(['walde-chat-', 'walde-step-']);
  });
});
