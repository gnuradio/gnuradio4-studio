import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapBlockDetailsDto } from '../../../lib/api/block-details';
import { blockDetailsDtoSchema } from '../../../lib/dto/block-details';
import { editorNodeIdentity } from '../../graph-editor/model/types';
import { resolveGraphVariables } from '../../variables/model/resolveGraphVariables';
import { createExpressionHistory, propagateRuntimeSettings, writeManualSettings } from './propagate-runtime-settings';

const details = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
  id: 'test::Source', name: 'Source',
  parameters: [
    { name: 'tone_frequency', type: 'float' },
    { name: 'n_inputs', update_policy: 'topology' },
    { name: 'period', update_policy: 'stopped' },
    { name: 'status', runtime_mutability: 'read_only' },
    { name: 'future', update_policy: 'other' },
    { name: 'malformed', update_policy: false },
    { name: 'autoscale', type: 'int' },
    { name: 'unresolved' },
  ],
}));

function input() {
  const identity = Symbol();
  const node = {
    instanceId: 'src', blockTypeId: details.blockTypeId, displayName: 'Source',
    parameters: {}, position: { x: 0, y: 0 }, [editorNodeIdentity]: identity,
  };
  const parameters = Object.fromEntries([...details.parameters.map(p => p.name), 'absent'].map(name => [
    name, { kind: 'expression' as const, expr: name === 'unresolved' ? 'missing' : '5 * 2' },
  ]));
  const { parametersByNodeId } = resolveGraphVariables({
    format: 'gr4-studio.graph', version: 2, metadata: { name: 'live' },
    graph: { nodes: [{ id: 'src', blockType: node.blockTypeId, position: node.position,
      parameters: { ...parameters, autoscale: { kind: 'literal', value: false } } }], edges: [] },
  });
  return {
    channelKey: 'test-execution', history: createExpressionHistory(), target: Symbol(), executionId: 'first', submittedParametersByNodeId: {},
    isCurrent: () => true, verifyExecution: async () => true,
    sessionId: 'running', submittedNodeIdentities: new Map([['src', identity]]),
    nodes: [node], blockDetailsByType: new Map([[node.blockTypeId, details]]), parametersByNodeId,
  };
}

describe('runtime expression updates', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends only eligible expressions and requests readback after acceptance', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
      Response.json({ session_id: 'running', block: 'src', applied_via: 'staged_settings', execution_id: new URL(String(url), 'http://test').searchParams.get('execution_id'), accepted: true }));
    const onAccepted = vi.fn(async () => {});
    const skipped = await propagateRuntimeSettings({ ...input(), onAccepted });
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ tone_frequency: 10 });
    expect(onAccepted).toHaveBeenCalledWith('src');
    expect(skipped).toHaveLength(7);
    for (const name of ['n_inputs', 'period', 'status', 'future', 'malformed', 'absent', 'unresolved']) {
      expect(skipped.some(message => message.startsWith('src.' + name + ' '))).toBe(true);
    }
  });

  it('uses the live editor constraints and preserves wide expression values', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response());
    const args = input();
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      id: details.blockTypeId, name: 'Source', parameters: [
        { name: 'tone_frequency', type: 'float', maximum: 10, maximum_excluded: true },
        { name: 'wide', type: 'int', declared_type: 'uint64' },
        { name: 'rounded', type: 'int', declared_type: 'uint64' },
      ],
    }));
    const tone = args.parametersByNodeId.src.tone_frequency;
    const skipped = await propagateRuntimeSettings({
      ...args, blockDetailsByType: new Map([[block.blockTypeId, block]]),
      parametersByNodeId: { src: {
        tone_frequency: tone, wide: { ...tone, value: '9007199254740993' },
        rounded: { ...tone, value: Number.MAX_SAFE_INTEGER + 1 },
      } },
    });
    expect(skipped).toHaveLength(2);
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ wide: '9007199254740993' });
  });

  it('compares each expression with its submitted or last accepted value across moves and restarts', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
      Response.json({ session_id: 'running', block: 'src', applied_via: 'staged_settings', execution_id: new URL(String(url), 'http://test').searchParams.get('execution_id'), accepted: true }));
    const args = input();
    const src = args.parametersByNodeId.src;
    const parameters = (frequency: number, scale: number) => ({ src: {
      tone_frequency: { ...src.tone_frequency, value: frequency },
      autoscale: { ...src.tone_frequency, value: scale },
    } });
    const submittedParametersByNodeId = parameters(2, 1);
    const propagate = (frequency: number, scale: number, executionId = 'first') => propagateRuntimeSettings({
      ...args, executionId, submittedParametersByNodeId, parametersByNodeId: parameters(frequency, scale),
    });
    await propagate(2, 1);
    args.nodes[0].position.x = 50;
    await propagate(2, 1);
    expect(request).not.toHaveBeenCalled();
    await propagate(2, 0);
    await propagate(2, 0);
    await propagate(3, 0);
    await propagate(2, 0);
    await propagate(2, 1, 'restart');
    await propagate(3, 1, 'restart');
    expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { autoscale: 0 }, { tone_frequency: 3 }, { tone_frequency: 2 }, { tone_frequency: 3 },
    ]);
  });

  function response(accepted = true, execution = 'first') {
    return Response.json({ session_id: 'running', block: 'src', applied_via: 'staged_settings', execution_id: execution, accepted });
  }

  function scenario() {
    const args = input();
    const frequency = { ...args.parametersByNodeId.src.tone_frequency, dependencies: ['base'] };
    const verifyExecution = vi.fn(async () => true);
    const propagate = (value: number, options: Partial<Parameters<typeof propagateRuntimeSettings>[0]> = {}) =>
      propagateRuntimeSettings({
        ...args, verifyExecution, edit: { variable: 'base', repeated: false },
        parametersByNodeId: { src: { tone_frequency: { ...frequency, value } } },
        ...options,
      });
    const manual = (write: () => Promise<void>) => writeManualSettings(
      args.history, args.submittedNodeIdentities, { ...args, uniqueName: 'src' }, ['tone_frequency'], write,
    );
    let release!: (value: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    const request = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(held)
      .mockImplementation(async url => response(true, new URL(String(url), 'http://test').searchParams.get('execution_id')!));
    const patches = () => request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    return { args, frequency, propagate, manual, request, patches, release, verifyExecution };
  }

  it('retries a failed expression only on an explicit repeat of its input', async () => {
    const { propagate, request, release, patches } = scenario();
    const first = propagate(3);
    await propagate(3);
    release(response(false));
    await expect(first).rejects.toThrow();
    await propagate(3);
    await propagate(3, { edit: { variable: 'other', repeated: true } });
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
    const edit = { variable: 'base', repeated: true };
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(propagate(3, { edit })).rejects.toThrow();
    await propagate(3, { edit });
    expect(request).toHaveBeenCalledTimes(2);
    await propagate(3, { edit: { variable: 'base', repeated: true } });
    await propagate(3, { edit: { variable: 'base', repeated: true } });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('a manual edit supersedes a failed value until the expression changes', async () => {
    const { propagate, manual, release, patches } = scenario();
    const first = propagate(3);
    release(response(false));
    await expect(first).rejects.toThrow();
    await manual(async () => {});
    await propagate(3, { edit: { variable: 'base', repeated: true } });
    await propagate(4);
    expect(patches()).toEqual([{ tone_frequency: 3 }, { tone_frequency: 4 }]);
  });

  it.each([true, false])('coalesces conflicts and orders other fields behind the active block write (accepted=%s)', async (accepted) => {
    const { frequency, propagate, release, patches } = scenario();
    const first = propagate(3);
    await Promise.resolve();
    const middle = propagate(5);
    const last = propagate(4, { parametersByNodeId: { src: {
      tone_frequency: { ...frequency, value: 4 },
      autoscale: { ...frequency, value: 0 },
    } } });
    await Promise.resolve();
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
    release(response(accepted));
    if (accepted) await first;
    else await expect(first).rejects.toThrow();
    await Promise.all([middle, last]);
    expect(patches()).toEqual([{ tone_frequency: 3 }, { autoscale: 0 }, { tone_frequency: 4 }]);
  });

  it('discards a queued expression when a manual edit takes over during delivery', async () => {
    const { propagate, release, patches, manual } = scenario();
    const first = propagate(3);
    await Promise.resolve();
    const queued = propagate(4);
    const write = vi.fn(async () => {});
    const edit = manual(write);
    expect(write).not.toHaveBeenCalled();
    release(response());
    await Promise.all([first, queued, edit]);
    expect(write).toHaveBeenCalledOnce();
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
  });

  it('cancels a queued value on lost permission and keeps later edits behind the active POST', async () => {
    const { propagate, release, patches } = scenario();
    const first = propagate(3);
    await Promise.resolve();
    const queued = propagate(4);
    await propagate(4, { blockDetailsByType: new Map() });
    await propagate(4);
    const next = propagate(5);
    await Promise.resolve();
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
    release(response());
    await Promise.all([first, queued, next]);
    expect(patches()).toEqual([{ tone_frequency: 3 }, { tone_frequency: 5 }]);
  });

  it.each([true, false])('revalidates the unsent value on tab return (release while away=%s)', async (early) => {
    const { propagate, release, patches, verifyExecution } = scenario();
    let active = true;
    const original = { isCurrent: () => active };
    const first = propagate(3, original);
    await Promise.resolve();
    const queued = propagate(4, original);
    active = false;
    if (early) {
      release(response());
      await Promise.all([first, queued]);
    }
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
    const target = Symbol();
    const resumed = propagate(4, { target });
    if (!early) release(response());
    await Promise.all([first, queued, resumed]);
    await propagate(4, { target: Symbol() });
    expect(verifyExecution).toHaveBeenCalledOnce();
    expect(patches()).toEqual([{ tone_frequency: 3 }, { tone_frequency: 4 }]);
  });

  it.each(['binding', 'permission', 'manual edit', 'execution'])('does not resume after a change to %s', async change => {
    const { propagate, frequency, release, patches, manual } = scenario();
    const first = propagate(3);
    await Promise.resolve();
    const queued = propagate(4, { isCurrent: () => false });
    release(response());
    await Promise.all([first, queued]);

    const target = Symbol();
    if (change === 'binding') {
      await propagate(4, { target, parametersByNodeId: { src: { tone_frequency: {
        ...frequency, binding: { kind: 'expression', expr: 'other' }, value: 4,
      } } } });
    } else if (change === 'permission') {
      await propagate(4, { target, blockDetailsByType: new Map() });
    } else if (change === 'manual edit') {
      await manual(async () => {});
    } else {
      await expect(propagate(4, { target, verifyExecution: async () => false })).rejects.toThrow('execution changed');
    }
    await propagate(4, { target: Symbol() });
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
  });

  it('checks current eligibility again after the verification GET', async () => {
    const { propagate, release, patches } = scenario();
    const first = propagate(3);
    await Promise.resolve();
    let current = true;
    const queued = propagate(4, {
      isCurrent: () => current,
      verifyExecution: async () => { current = false; return true; },
    });
    release(response());
    await Promise.all([first, queued]);
    expect(patches()).toEqual([{ tone_frequency: 3 }]);
  });

  it('a restart drops queued work and the new run can write before the old reply', async () => {
    const { propagate, release, patches } = scenario();
    const first = propagate(3);
    await Promise.resolve();
    const queued = propagate(4);
    await propagate(6, { executionId: 'second', channelKey: 'second' });
    release(response());
    await Promise.all([first, queued]);
    expect(patches()).toEqual([{ tone_frequency: 3 }, { tone_frequency: 6 }]);
  });

  it('ignores a reused ID and accepts a fresh submission with its own node identity', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
      Response.json({ session_id: 'running', block: 'src', applied_via: 'staged_settings', execution_id: new URL(String(url), 'http://test').searchParams.get('execution_id'), accepted: true }));
    const args = input();
    await propagateRuntimeSettings(args);
    const replacement = input();
    await propagateRuntimeSettings({ ...args, nodes: replacement.nodes });
    expect(request).toHaveBeenCalledTimes(1);
    await propagateRuntimeSettings({ ...replacement, history: args.history, executionId: 'next' });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not send a patch without catalog metadata', async () => {
    const request = vi.spyOn(globalThis, 'fetch');
    const skipped = await propagateRuntimeSettings({ ...input(), blockDetailsByType: new Map() });
    expect(skipped[0]).toContain('metadata');
    expect(request).not.toHaveBeenCalled();
  });
});
