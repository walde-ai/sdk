import { expect, it } from 'vitest';

import { composeGoalMessage } from '../goal-message';

it('composeGoalMessage writes the goal, and the input as JSON without white space', () => {
  expect(composeGoalMessage('Classify the request and extract the ordered items.', { message: 'Two blue coats, please', senderPhone: '+44 7700 900123' })).toBe([
    'Goal:',
    'Classify the request and extract the ordered items.',
    '',
    'Input:',
    '{"message":"Two blue coats, please","senderPhone":"+44 7700 900123"}',
  ].join('\n'));
});
