import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AgentBundleFilesV1, AgentBundleToolAnswerV1 } from '@/sdk/contracts/agent-bundle/v1/agent-bundle-v1';
import { GetOrder, ReadSheet, RecordRefund, Refunds, Support, agentClassWith, profileClassWith, stepClassWith } from '@/sdk/domain/entities/__tests__/agent-fixtures';
import { WaldeFileView } from '@/sdk/domain/entities/file-view';
import { ownCaseOf } from '@/sdk/domain/entities/case/own-case';
import { WaldeCases } from '@/sdk/domain/entities/grant/case-grant';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import type { ITaskCaseRepository, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import { resetDefaultWaldeTaskCaseRepositoryFactory, setDefaultWaldeTaskCaseRepositoryFactory } from '@/sdk/make-walde-cloud';
import { WALDE_SDK_VERSION } from '@/sdk/version';

import { createAgentBundle } from '../create-agent-bundle';
import { createToolRun } from '../tool-testing';

const bundle = createAgentBundle({
  taskName: 'walde-chat-support-chat',
  agent: { name: 'support', agentClass: Support },
  profile: { name: 'support-chat', profileClass: profileClassWith({}) },
  tools: [{ toolClass: GetOrder, fileName: 'get-order' }, { toolClass: RecordRefund, fileName: 'record-refund' }],
  skills: [{ skillClass: Refunds, name: 'refunds', description: 'How to refund.', text: '# Refunds\n' }],
});

describe('createAgentBundle', () => {
  /**
   * The contract between a pushed bundle and Walde's container image. A
   * change of this shape breaks the hosts already deployed: publish a new
   * version of the contract instead of changing this test.
   */
  it('answers the frozen shape of AgentBundleV1', () => {
    expect(bundle).toEqual({
      apiVersion: '2026-12-27',
      sdkVersion: WALDE_SDK_VERSION,
      taskName: 'walde-chat-support-chat',
      agent: 'support',
      profile: 'support-chat',
      model: 'anthropic/claude-opus-5-5',
      instructions: 'You answer questions about orders.',
      tools: ['get_order', 'record_refund'].map((name) => ({ name, description: expect.any(String), inputSchema: expect.objectContaining({ type: 'object' }), invoke: expect.any(Function) })),
      skills: [{ name: 'refunds', description: 'How to refund.', files: { 'SKILL.md': '# Refunds\n' } }],
      step: null,
    });
    expect(Object.isFrozen(bundle)).toBe(true);
  });

  /** As above: publish a new version instead of changing this test. */
  it('answers the frozen shape of AgentBundleV2 for an agent that needs something of its model', () => {
    const needingProfile = profileClassWith({});
    const needing = createAgentBundle({
      taskName: 'walde-step-classify',
      agent: { name: 'support', agentClass: agentClassWith({ tools: [GetOrder, ReadSheet.optional()] }) },
      profile: { name: 'support-chat', profileClass: needingProfile },
      tools: [{ toolClass: GetOrder, fileName: 'get-order' }, { toolClass: ReadSheet, fileName: 'read-sheet' }],
      skills: [],
      step: { name: 'classify', stepClass: stepClassWith({ agent: needingProfile, tools: [WaldeFileView.pdfs()] }), tools: [] },
    });
    const toolWith = (name: string, needs: readonly string[], required: boolean) => (
      { name, description: expect.any(String), inputSchema: expect.objectContaining({ type: 'object' }), invoke: expect.any(Function), needs, required }
    );
    expect(needing).toEqual({
      apiVersion: '2026-12-28',
      sdkVersion: WALDE_SDK_VERSION,
      taskName: 'walde-step-classify',
      agent: 'support',
      profile: 'support-chat',
      model: 'anthropic/claude-opus-5-5',
      instructions: 'You help.',
      tools: [toolWith('get_order', [], true), toolWith('read_sheet', ['images'], false)],
      skills: [],
      step: expect.objectContaining({ name: 'classify' }),
      requiredFileViewing: ['pdfs'],
    });
    expect(Object.isFrozen(needing)).toBe(true);
  });

  it('runs a tool and answers how the call ended with the text of the model', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    const call = { run: createToolRun({ id: 'run-7' }), signal: new AbortController().signal };
    await expect(bundle.tools[0].invoke({}, call)).resolves.toEqual({ kind: 'succeeded', text: '"ok"' });
    await expect(bundle.tools[0].invoke('text', call)).resolves.toMatchObject({ kind: 'invalid-input', text: expect.stringMatching(/^Error: The input of get_order is not valid: /) });
    vi.restoreAllMocks();
    expect(lines.map((line) => JSON.parse(line) as unknown)).toMatchObject([{ message: 'tool.input.rejected', executionId: 'run-7', taskKind: 'agent', triggerKind: 'agent-run', agent: 'support', tool: expect.stringMatching(/^[a-z_]+$/) }]);
  });

  it('keeps the case of the run apart from what a tool reads, for each call on its own', async () => {
    const seen: { readonly context: WaldeToolContext; readonly ownCase: string | null }[] = [];
    class LookUp extends WaldeTool<unknown, string> {
      readonly description = 'Looks something up.';
      readonly inputSchema = z.object({});
      readonly outputSchema = z.string();

      async handler(): Promise<string> {
        await Promise.resolve();
        seen.push({ context: this.context, ownCase: ownCaseOf(this.context) });
        return 'ok';
      }
    }
    const { tools: [lookUp] } = createAgentBundle({
      taskName: 'walde-step-classify',
      agent: { name: 'support', agentClass: agentClassWith({ tools: [LookUp] }) },
      profile: { name: 'support-fast', profileClass: profileClassWith({}) },
      tools: [{ toolClass: LookUp, fileName: 'look-up' }],
      skills: [],
    });
    const run = createToolRun({ id: 'run-7' });
    const { signal } = new AbortController();

    await Promise.all([lookUp.invoke({}, { run, signal, ownCaseId: 'case-a' }), lookUp.invoke({}, { run, signal, ownCaseId: 'case-b' })]);
    // A host from before the member, and every chat.
    await lookUp.invoke({}, { run, signal });

    expect(seen.map(({ ownCase }) => ownCase)).toEqual(['case-a', 'case-b', null]);
    for (const { context } of seen) {
      expect(context.run).toBe(run);
      expect(Object.keys(context).sort()).toEqual(['files', 'logger', 'run', 'signal']);
    }
  });

  describe('with the files of the run (#2258)', () => {
    class MakeReport extends WaldeTool<{ sheetId: string }, unknown> {
      readonly description = 'Makes the report of a sheet.';
      readonly inputSchema = z.object({ sheetId: z.string() });
      readonly outputSchema = z.unknown();

      async handler({ sheetId }: { sheetId: string }): Promise<unknown> {
        const sheet = await this.context.files.open(sheetId);
        const { id } = await this.context.files.add({ name: 'report.txt', contentType: 'text/plain', body: `Total of ${sheet.name}: ${sheet.bytes.byteLength}` });
        return { reportId: id };
      }
    }
    const call = async (files: AgentBundleFilesV1 | undefined): Promise<AgentBundleToolAnswerV1> => {
      const { tools: [tool] } = createAgentBundle({
        taskName: 'walde-step-classify',
        agent: { name: 'support', agentClass: agentClassWith({ tools: [MakeReport] }) },
        profile: { name: 'support-fast', profileClass: profileClassWith({}) },
        tools: [{ toolClass: MakeReport, fileName: 'make-report' }],
        skills: [],
      });
      return await tool.invoke({ sheetId: 'file-1' }, { run: createToolRun(), signal: new AbortController().signal, ...(files === undefined ? {} : { files }) });
    };
    const added: unknown[] = [];
    const host: AgentBundleFilesV1 = {
      open: async (id) => ({ kind: 'done', answer: { name: `${id}.jpg`, contentType: 'image/jpeg', bytes: new Uint8Array(3) } }),
      add: async (file) => { added.push(file); return { kind: 'done', answer: { id: 'file-2' } }; },
    };

    beforeEach(() => { added.length = 0; });

    it('opens one and adds another through the host, a text as its bytes', async () => {
      expect(await call(host)).toEqual({ kind: 'succeeded', text: '{"reportId":"file-2"}' });
      expect(added).toEqual([{ name: 'report.txt', contentType: 'text/plain', bytes: new TextEncoder().encode('Total of file-1.jpg: 3') }]);
    });

    it('tells the model why the host refuses, and only that something failed when the platform did', async () => {
      const refusing = async (): Promise<{ kind: 'refused'; text: string }> => ({ kind: 'refused', text: 'You have no file with this id.' });
      expect(await call({ ...host, open: refusing })).toEqual({ kind: 'failed', text: 'Error: You have no file with this id.' });
      expect(await call({ ...host, add: refusing })).toEqual({ kind: 'failed', text: 'Error: You have no file with this id.' });
      expect(await call({ ...host, open: async () => { throw new Error('The API answered 500.'); } })).toEqual({ kind: 'failed', text: 'Error: make_report failed.' });
    });

    it('fails on a host from before the files, and runs every tool that uses none', async () => {
      expect(await call(undefined)).toEqual({ kind: 'failed', text: 'Error: make_report failed.' });
    });
  });

  it('lets a tool with the grant use the cases in the name of the task of the bundle, with the case of the run', async () => {
    class LookUpCase extends WaldeTool<unknown, string> {
      readonly description = 'Looks up a case.';
      readonly inputSchema = z.object({});
      readonly outputSchema = z.string();
      readonly permissions = [WaldeCases.grant().read()];

      async handler(): Promise<string> {
        const item = await this.cloud().case({ reference: 7 }).get().resolve();
        return item.isErr() ? item.unwrapErr().message : 'read';
      }
    }
    const invocations: TaskCaseInvocation[] = [];
    const cases = { onCase: async () => ({ id: 'case-1', reference: 7, requester: { kind: 'none' } }) } as unknown as ITaskCaseRepository;
    setDefaultWaldeTaskCaseRepositoryFactory({
      create: (invocation) => {
        invocations.push(invocation);
        return cases;
      },
    });
    const { tools: [lookUpCase] } = createAgentBundle({
      taskName: 'walde-step-classify',
      agent: { name: 'support', agentClass: agentClassWith({ tools: [LookUpCase] }) },
      profile: { name: 'support-fast', profileClass: profileClassWith({}) },
      tools: [{ toolClass: LookUpCase, fileName: 'look-up-case' }],
      skills: [],
    });
    const call = { run: createToolRun({ id: 'run-7' }), signal: new AbortController().signal };
    try {
      await expect(lookUpCase.invoke({}, { ...call, ownCaseId: 'case-a' })).resolves.toEqual({ kind: 'succeeded', text: '"read"' });
      await expect(lookUpCase.invoke({}, call)).resolves.toEqual({ kind: 'succeeded', text: '"read"' });
    } finally {
      resetDefaultWaldeTaskCaseRepositoryFactory();
    }
    expect(invocations.map(({ ownCase, task }) => [task, ownCase])).toEqual([['walde-step-classify', 'case-a'], ['walde-step-classify', null]]);
  });

  it('answers the step of an agent step, with its tools behind those of the agent and its two parsers', () => {
    const profileClass = profileClassWith({});
    const stepBundle = createAgentBundle({
      taskName: 'walde-step-classify',
      agent: { name: 'support', agentClass: agentClassWith({ tools: [GetOrder] }) },
      profile: { name: 'support-fast', profileClass },
      tools: [{ toolClass: GetOrder, fileName: 'get-order' }],
      skills: [],
      step: {
        name: 'classify',
        stepClass: stepClassWith({
          agent: profileClass,
          tools: [RecordRefund],
          inputSchema: z.object({ message: z.string().trim() }),
          outputSchema: z.object({ items: z.array(z.object({ quantity: z.number() })), kind: z.string().default('unclear') }),
        }),
        tools: [{ toolClass: RecordRefund, fileName: 'record-refund' }],
      },
    });
    expect(stepBundle.tools.map(({ name }) => name)).toEqual(['get_order', 'record_refund']);
    expect(stepBundle.step).toEqual({
      name: 'classify',
      goal: 'Classify the request.',
      outputJsonSchema: expect.objectContaining({ type: 'object', required: ['items'] }),
      parseInput: expect.any(Function),
      parseOutput: expect.any(Function),
    });
    const { parseInput, parseOutput } = stepBundle.step!;
    expect(parseInput({ message: ' coats ' })).toEqual({ kind: 'valid', value: { message: 'coats' } });
    expect(parseOutput({ items: [] })).toEqual({ kind: 'valid', value: { items: [], kind: 'unclear' } });
    expect(parseOutput({ items: [{ quantity: 'two' }] })).toEqual({
      kind: 'invalid', text: 'items.0.quantity: Invalid input: expected number, received string', paths: ['items.0.quantity'],
    });
  });

  it('names at most ten fields for a log, and none that only the value has', () => {
    const schema = z.object({
      by: z.record(z.string(), z.object({ phone: z.string() })),
      either: z.union([z.object({ kind: z.literal('a'), size: z.number() }), z.object({ kind: z.literal('b'), pair: z.tuple([z.string(), z.object({ deep: z.number() })]) })]),
      list: z.array(z.string()),
    });
    const profileClass = profileClassWith({});
    const { step } = createAgentBundle({
      taskName: 'walde-step-classify',
      agent: { name: 'support', agentClass: agentClassWith({}) },
      profile: { name: 'support-fast', profileClass },
      tools: [],
      skills: [],
      step: { name: 'classify', stepClass: stepClassWith({ agent: profileClass, inputSchema: schema, outputSchema: schema }), tools: [] },
    });
    const valid = { by: {}, either: { kind: 'a', size: 1 }, list: [] };
    const pathsOf = (parse: typeof step.parseInput, value: object) => {
      const parsed = parse({ ...valid, ...value });
      return parsed.kind === 'invalid' ? parsed.paths : parsed;
    };

    for (const parse of [step!.parseInput, step!.parseOutput]) {
      expect(pathsOf(parse, { by: { 'ada@example.com': { phone: 1 } } })).toEqual(['by.*.phone']);
      expect(pathsOf(parse, { list: Array(30).fill(1) })).toEqual(Array.from({ length: 10 }, (_, index) => `list.${index}`));
      expect(pathsOf(parse, { either: 1 })).toEqual(['either']);
    }
  });

  it('refuses what a step of a workflow may not return, as the result of a task is refused, and the model can correct it', () => {
    const profileClass = profileClassWith({});
    const schema = z.object({ prices: z.array(z.string().transform(Number)), tree: z.unknown() });
    const { step } = createAgentBundle({
      taskName: 'walde-step-classify',
      agent: { name: 'support', agentClass: agentClassWith({}) },
      profile: { name: 'support-fast', profileClass },
      tools: [],
      skills: [],
      step: {
        name: 'classify',
        stepClass: stepClassWith({ agent: profileClass, inputSchema: schema, outputSchema: z.object({ prices: z.array(z.string().transform(Number)), tree: z.json() }) }),
        tools: [],
      },
    });
    const nested = (levels: number): unknown => Array.from({ length: levels }).reduce<unknown>((inner) => [inner], 1);

    expect(step!.parseOutput({ prices: ['1'], tree: nested(199) })).toMatchObject({ kind: 'valid' });
    expect(step!.parseOutput({ prices: ['1', 'free'], tree: 1 })).toEqual({ kind: 'invalid', text: 'prices.1: must be a finite number', paths: ['prices.1'] });
    expect(step!.parseOutput({ prices: [], tree: nested(200) })).toEqual({ kind: 'invalid', text: 'input: is nested more than 200 levels deep', paths: ['input'] });
  });

  describe('the parsers of a step never throw', () => {
    const parsersOf = (schema: z.ZodType) => {
      const profileClass = profileClassWith({});
      const { step } = createAgentBundle({
        taskName: 'walde-step-classify',
        agent: { name: 'support', agentClass: agentClassWith({}) },
        profile: { name: 'support-fast', profileClass },
        tools: [],
        skills: [],
        step: { name: 'classify', stepClass: stepClassWith({ agent: profileClass, inputSchema: schema, outputSchema: schema }), tools: [] },
      });
      return [step!.parseInput, step!.parseOutput];
    };

    it.each([
      ['refinement', z.object({ id: z.string().refine(async () => true) })],
      ['transform', z.object({ id: z.string().transform(async (id) => id) })],
    ])('a schema with an asynchronous %s has a code of its own, which no model can correct', (_label, schema) => {
      for (const parse of parsersOf(schema)) {
        expect(parse({ id: 'a' })).toEqual({
          kind: 'failed', code: 'schema/async', errorName: '', text: 'The schema has an asynchronous refinement or transform, and the schemas of an agent step are synchronous.',
        });
      }
    });

    it('a refinement that throws is a failure of the schema', () => {
      const schema = z.object({ id: z.string().refine(() => { throw new RangeError('no table'); }) });
      for (const parse of parsersOf(schema)) {
        expect(parse({ id: 'a' })).toEqual({ kind: 'failed', code: 'schema/threw', errorName: 'RangeError', text: 'The schema threw: no table' });
      }
    });

    it('a value that JSON cannot carry is a failure of the schema, which no model can correct', () => {
      const schema = z.object({ id: z.string().transform((id) => BigInt(id)) });
      for (const parse of parsersOf(schema)) {
        expect(parse({ id: '1' })).toEqual({ kind: 'failed', code: 'schema/not-json', errorName: '', text: expect.stringMatching(/JSON cannot carry: .*BigInt/) });
      }
    });
  });
});
