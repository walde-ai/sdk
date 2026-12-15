import { describe, expect, it } from 'vitest';

import { JsonTaskLogger, TASK_LOG_SOURCE } from '../json-task-logger';

/** The logger of a running Task: one compact JSON line per call, on the standard output by default. */
describe('JsonTaskLogger', () => {
  const binding = { execution: { id: 'req-1', taskName: 'contact-form', taskKind: 'api' as const }, triggerKind: 'http-api' };

  function loggerCapturing(): { logger: JsonTaskLogger; lines: string[] } {
    const lines: string[] = [];
    return { logger: new JsonTaskLogger(binding, (line) => lines.push(line)), lines };
  }

  it('writes one compact JSON line per call to the writer it is given', () => {
    const { logger, lines } = loggerCapturing();

    logger.info('contact submission accepted', { path: '/_walde/api/contact-form' });
    logger.warn('slow upstream');

    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toContain('\n');
    expect(lines[0]).toBe(JSON.stringify(JSON.parse(lines[0])));
  });

  it('stamps every line with the time, the severity, the source, the execution, the task, the kind and the trigger', () => {
    const { logger, lines } = loggerCapturing();

    logger.error('failed');

    expect(JSON.parse(lines[0])).toMatchObject({
      severity: 'ERROR',
      source: TASK_LOG_SOURCE,
      executionId: 'req-1',
      taskName: 'contact-form',
      taskKind: 'api',
      triggerKind: 'http-api',
      message: 'failed',
    });
    expect(JSON.parse(lines[0]).timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(TASK_LOG_SOURCE).toBe('walde-task-lambda');
  });

  it('carries the four severities', () => {
    const { logger, lines } = loggerCapturing();

    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');

    expect(lines.map((line) => JSON.parse(line).severity)).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR']);
  });

  it('carries the caller fields beside the message, and writes without them', () => {
    const { logger, lines } = loggerCapturing();

    logger.info('with fields', { path: '/x', attempt: 2, nested: { ok: true } });
    logger.info('without fields');

    expect(JSON.parse(lines[0])).toMatchObject({ message: 'with fields', path: '/x', attempt: 2, nested: { ok: true } });
    expect(JSON.parse(lines[1])).toEqual(expect.objectContaining({ message: 'without fields' }));
    expect(Object.keys(JSON.parse(lines[1]))).not.toContain('fields');
  });

  it('lets no caller field overwrite a system key', () => {
    const { logger, lines } = loggerCapturing();

    logger.info('real message', { message: 'forged', severity: 'DEBUG', taskName: 'other', executionId: 'forged', source: 'elsewhere', taskKind: 'task', triggerKind: 'other' });

    expect(JSON.parse(lines[0])).toMatchObject({
      message: 'real message',
      severity: 'INFO',
      taskName: 'contact-form',
      executionId: 'req-1',
      source: TASK_LOG_SOURCE,
      taskKind: 'api',
      triggerKind: 'http-api',
    });
  });

  it('writes to the standard output when no writer is given', async () => {
    const written: string[] = [];
    const original = console.log;
    console.log = (line: string): void => {
      written.push(line);
    };
    try {
      new JsonTaskLogger(binding).info('to stdout');
    } finally {
      console.log = original;
    }

    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0]).message).toBe('to stdout');
  });
});
