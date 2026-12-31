import type { BlockDetails } from '../../../lib/api/block-details';
import { blockChannel } from './control-service';
import { validatePatch } from './scoped-settings';
import { setBlockSettings } from '../../../lib/api/block-settings';
import { editorNodeIdentity, type EditorGraphNode } from '../../graph-editor/model/types';
import { prepareRuntimeSetting, runtimeWriteRestriction } from '../../inspector/runtime-settings-model';
import type { ResolvedGraphVariables } from '../../variables/model/resolveGraphVariables';
import type { JsonPrimitive } from '../../variables/model/types';

type Intent = { target: symbol; expression: string; value: JsonPrimitive; variable?: string };
type Setting = {
  unsent?: Intent;
  observed?: JsonPrimitive;
  failedInput?: string;
  cancelled?: boolean;
  tail?: Promise<void>;
};
function cancel(setting: Setting) {
  delete setting.unsent;
  delete setting.failedInput;
  setting.cancelled = true;
}

export type VariableEdit = { variable: string; repeated: boolean };
type Submission = ReadonlyMap<string, symbol>;
type Execution = {
  sessionId: string;
  executionId: string;
  nodes: Map<symbol, Map<string, Setting>>;
  lastEdit?: VariableEdit;
};

// The submission map survives tab switches and is released with its session.
export function createExpressionHistory() {
  return new WeakMap<Submission, Execution>();
}

type History = ReturnType<typeof createExpressionHistory>;

export function supersedeExpressions(
  history: History,
  submission: Submission | null | undefined,
  target: { sessionId: string; executionId: string; uniqueName: string },
  names: string[],
) {
  const execution = submission && history.get(submission);
  const identity = submission?.get(target.uniqueName);
  const values = execution && identity && execution.sessionId === target.sessionId &&
    execution.executionId === target.executionId ? execution.nodes.get(identity) : undefined;
  const settings = names.flatMap(name => values?.get(name) ?? []);
  settings.forEach(cancel);
  return settings;
}

// A manual edit takes precedence over queued expressions and outstanding
// retries. Wait for any POST already in flight before verifying the edit.
export async function writeManualSettings(
  history: History,
  submission: Submission | null | undefined,
  target: { sessionId: string; executionId: string; uniqueName: string },
  names: string[],
  write: () => Promise<void>,
) {
  const settings = supersedeExpressions(history, submission, target, names);
  if (!settings.length) return write();

  const previous = settings.flatMap(setting => setting.tail ?? []);
  const done = Promise.all(previous).then(write);
  const tail = done.catch(() => {});
  for (const setting of settings) setting.tail = tail;
  try {
    await done;
  } finally {
    for (const setting of settings) {
      if (setting.tail === tail) delete setting.tail;
    }
  }
}

type Parameters = ResolvedGraphVariables['parametersByNodeId'];
type Change = { name: string; intent: Intent; value: JsonPrimitive; setting: Setting; resumed: boolean };

export async function propagateRuntimeSettings({
  history,
  channelKey,
  target,
  sessionId,
  executionId,
  submittedParametersByNodeId,
  submittedNodeIdentities,
  nodes,
  blockDetailsByType,
  parametersByNodeId,
  edit,
  isCurrent,
  verifyExecution,
  onAccepted,
}: {
  history: History;
  channelKey: string;
  target: symbol;
  sessionId: string;
  executionId: string;
  submittedParametersByNodeId: Parameters;
  submittedNodeIdentities: Submission;
  nodes: readonly EditorGraphNode[];
  blockDetailsByType: ReadonlyMap<string, BlockDetails>;
  parametersByNodeId: Parameters;
  edit?: VariableEdit;
  isCurrent: () => boolean;
  verifyExecution: () => Promise<boolean>;
  onAccepted?: (nodeId: string) => Promise<void>;
}): Promise<string[]> {
  let execution = history.get(submittedNodeIdentities);
  if (!execution || execution.sessionId !== sessionId || execution.executionId !== executionId) {
    execution = { sessionId, executionId, nodes: new Map() };
    history.set(submittedNodeIdentities, execution);
  }

  // A new edit object marks a user action. Re-evaluating the same edit after
  // a layout change must never retry a failed POST.
  const retryInput = edit?.repeated && edit !== execution.lastEdit ? edit.variable : undefined;
  execution.lastEdit = edit;

  const skipped: string[] = [];
  const requests: Promise<void>[] = [];
  for (const node of nodes) {
    const identity = node[editorNodeIdentity];
    if (!identity || submittedNodeIdentities.get(node.instanceId) !== identity) continue;

    const blockDetails = blockDetailsByType.get(node.blockTypeId);
    const parameters = parametersByNodeId[node.instanceId] ?? {};
    const values = execution.nodes.get(identity) ?? new Map<string, Setting>();
    execution.nodes.set(identity, values);
    // Independent settings need not wait for a busy parameter on the same block.
    const batches = new Map<Promise<void> | undefined, Change[]>();
    // Revoking eligibility cancels queued work but keeps the ordering
    // constraint imposed by a request that has already left the browser.
    for (const [name, setting] of values) {
      const binding = parameters[name]?.binding;
      if (binding?.kind !== 'expression' || (setting.unsent && binding.expr !== setting.unsent.expression)) {
        cancel(setting);
      }
    }
    for (const [name, resolved] of Object.entries(parameters)) {
      if (resolved.binding.kind !== 'expression') continue;
      const parameter = blockDetails?.parameters.find((entry) => entry.name === name);
      const restriction = runtimeWriteRestriction(parameter);
      if (restriction || resolved.state !== 'resolved' || resolved.value === undefined) {
        const setting = values.get(name);
        if (setting) cancel(setting);
        skipped.push(`${node.instanceId}.${name} — ${restriction ?? resolved.reason ?? 'Unresolved expression.'}`);
        continue;
      }
      if (!parameter) continue;
      const prepared = prepareRuntimeSetting(node.blockTypeId, parameter, resolved.value);
      if ('error' in prepared || typeof prepared.value === 'object') {
        const setting = values.get(name);
        if (setting) cancel(setting);
        skipped.push(`${node.instanceId}.${name} — ${'error' in prepared ? prepared.error : 'Expected a scalar.'}`);
        continue;
      }
      const submitted = submittedParametersByNodeId[node.instanceId]?.[name];
      const setting: Setting = values.get(name) ?? { observed: submitted?.value };
      values.set(name, setting);
      // Navigating away invalidates the dispatch guard. Until POST begins,
      // the same submitted binding can reclaim its latest edit on return.
      const pending = setting.unsent;
      const resumed = pending?.value === resolved.value && pending.target !== target;
      if (!resumed && setting.observed === resolved.value &&
          !(retryInput && setting.failedInput === retryInput)) continue;

      const intent = { target, expression: resolved.binding.expr, value: resolved.value,
        variable: resumed ? pending.variable : edit?.variable };
      setting.unsent = intent;
      setting.observed = resolved.value;
      setting.cancelled = false;
      delete setting.failedInput;
      const group = batches.get(setting.tail) ?? [];
      group.push({ name, intent, value: prepared.value, setting, resumed });
      batches.set(setting.tail, group);
    }

    for (const [previous, changes] of batches) {
      const eligible = () => {
        if (!isCurrent() || history.get(submittedNodeIdentities) !== execution ||
            submittedNodeIdentities.get(node.instanceId) !== identity) return [];
        return changes.filter(({ setting }) => !setting.cancelled && setting.tail === tail);
      };
      let accepted = false;
      const send = async () => {
        if (previous) await previous;
        if (previous || changes.some(change => change.resumed)) {
          if (!eligible().length) return;
          if (!await verifyExecution()) throw new Error('The runtime execution changed before the settings could be sent.');
        }
        const ready = eligible();
        if (!ready.length) return;
        const patch = Object.fromEntries(ready.map(({ name, value }) => [name, value]));
        validatePatch(blockDetails?.parameters ?? [], patch);
        await blockChannel(channelKey, node.instanceId).write(patch, async () => {
          if (eligible().length !== ready.length) throw new DOMException('Obsolete expression.', 'AbortError');
          for (const { setting } of ready) delete setting.unsent;
          const response = await setBlockSettings(sessionId, node.instanceId, patch, 'staged', undefined, executionId);
          if (!response.accepted || response.sessionId !== sessionId || response.block !== node.instanceId ||
              response.appliedVia !== 'staged_settings' ||
              (response.executionId === undefined ? !await verifyExecution() : response.executionId !== executionId)) {
            throw new Error(`Settings refused for ${node.instanceId}.`);
          }
          return response;
        });
        accepted = true;
      };
      const done = Promise.resolve().then(send);
      // A failure belongs to this attempt only. A later edit still gets a turn.
      const tail = done.catch(() => {});
      for (const { setting } of changes) setting.tail = tail;
      requests.push(done.then(async () => {
        if (accepted && isCurrent()) await onAccepted?.(node.instanceId);
      }, (error: unknown) => {
        for (const { setting, intent } of changes) {
          if (setting.tail !== tail || setting.cancelled) continue;
          if (setting.unsent && !isCurrent()) continue;
          delete setting.unsent;
          setting.failedInput = intent.variable;
        }
        throw error;
      }).finally(() => {
        for (const { setting } of changes) {
          if (setting.tail === tail) delete setting.tail;
        }
      }));
    }
  }

  await Promise.all(requests);
  return skipped;
}
