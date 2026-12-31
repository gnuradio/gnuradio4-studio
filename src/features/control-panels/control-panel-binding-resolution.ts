import { studioPropertyChoices } from '../block-properties/studio-properties';
import { getCompatibleControlWidgetInputKinds } from './control-panel-authoring';
import { matchingParameterChoice } from '../block-properties/parameter-presentation';
import { runtimeWriteRestriction } from '../inspector/runtime-settings-model';
import type { BlockDetails, BlockParameterMeta } from '../../lib/api/block-details';
import { editorNodeIdentity, type EditorGraphNode } from '../graph-editor/model/types';
import type {
  StudioControlPanelSpec,
  StudioControlWidgetInputKind,
  StudioControlWidgetSliderConfig,
  StudioControlWidgetBinding,
} from '../graph-document/model/studio-workspace';
import type { ExecutionState, GraphDriftState } from '../runtime-session/store/runtimeSessionStore';
import type { ResolvedGraphVariables } from '../variables/model/resolveGraphVariables';

export type ControlWidgetBindingState =
  | 'missing_node'
  | 'missing_parameter'
  | 'missing_variable'
  | 'incompatible_widget'
  | 'restricted'
  | 'offline'
  | 'stopped'
  | 'stale'
  | 'ready';

type ControlWidgetRuntimeState = {
  sessionId: string | null;
  session?: { executionId?: string | null } | null;
  executionState: ExecutionState;
  variableTargetsKnown: boolean;
  submittedNodeIdentities: ReadonlyMap<string, symbol> | null;
  graphDriftState: GraphDriftState;
};

export type ResolvedControlWidget = {
  id: string;
  label: string;
  binding: StudioControlWidgetBinding;
  inputKind: StudioControlWidgetInputKind;
  runtimeSessionId?: string | null;
  runtimeExecutionId?: string | null;
  expression?: boolean;
  currentValue: string;
  enumOptions?: readonly string[];
  enumLabels?: Record<string, string>;
  slider?: StudioControlWidgetSliderConfig;
  state: ControlWidgetBindingState;
  reason?: string;
  nodeDisplayName?: string;
  nodeBlockTypeId?: string;
  parameterMeta?: BlockParameterMeta;
  variableName?: string;
};

function stringifyResolvedValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  return String(value);
}

function deriveRuntimeState(runtime?: ControlWidgetRuntimeState | null): { state: ControlWidgetBindingState; reason: string } {
  if (!runtime?.sessionId) {
    return {
      state: 'offline',
      reason: 'No linked session is available for live control.',
    };
  }

  if (runtime.executionState !== 'running') {
    return {
      state: 'stopped',
      reason: `Linked session ${runtime.sessionId} is not running.`,
    };
  }

  if (runtime.graphDriftState !== 'in-sync') {
    return {
      state: 'stale',
      reason: runtime.graphDriftState === 'out-of-sync'
        ? `Linked session ${runtime.sessionId} is stale relative to the current graph.`
        : 'This tab has no verified submission for the linked session.',
    };
  }

  return {
    state: 'ready',
    reason: `Linked session ${runtime.sessionId} is running and in sync.`,
  };
}

export function resolveControlPanelWidgetBindings(input: {
  panel: StudioControlPanelSpec;
  nodeById: ReadonlyMap<string, EditorGraphNode>;
  blockDetailsByType: ReadonlyMap<string, BlockDetails>;
  resolvedGraph?: ResolvedGraphVariables;
  runtime?: ControlWidgetRuntimeState | null;
}): ResolvedControlWidget[] {
  return input.panel.widgets.map((widget) => {
    const label =
      widget.label?.trim() ||
      (widget.binding.kind === 'parameter' ? widget.binding.parameterName : widget.binding.variableName);
    if (widget.binding.kind === 'variable') {
      const variableResolution = input.resolvedGraph?.variablesByName[widget.binding.variableName];
      const displayValue =
        variableResolution?.value ??
        (variableResolution?.binding.kind === 'expression'
          ? variableResolution.binding.expr
          : variableResolution?.binding.value);
      if (!variableResolution) {
        return {
          id: widget.id,
          label: widget.label?.trim() || widget.binding.variableName,
          binding: widget.binding,
          inputKind: widget.inputKind,
          slider: widget.slider,
          runtimeSessionId: null,
          currentValue: '',
          state: 'missing_variable' as const,
          variableName: widget.binding.variableName,
          reason: `Variable ${widget.binding.variableName} was not found in the current graph.`,
        };
      }

      const expression = variableResolution.binding.kind === 'expression';
      const unknownTargets = input.runtime?.executionState === 'running'
        ? !input.runtime.variableTargetsKnown || input.runtime.graphDriftState !== 'in-sync'
        : !!input.runtime?.sessionId && input.runtime.executionState !== 'stopped';
      return {
        id: widget.id,
        label: widget.label?.trim() || widget.binding.variableName,
        binding: widget.binding,
        inputKind: widget.inputKind,
        slider: widget.slider,
        runtimeSessionId: input.runtime?.executionState === 'running' ? input.runtime.sessionId : null,
        runtimeExecutionId: input.runtime?.session?.executionId,
        currentValue: stringifyResolvedValue(displayValue),
        state: expression ? 'restricted' : unknownTargets ? 'stale' : 'ready',
        variableName: widget.binding.variableName,
        reason: expression ? 'Edit the expression or its inputs in Variables.' : unknownTargets ? 'Run this graph from this tab to enable live variable controls.'
          : variableResolution.reason ?? 'Variable is available for editing.',
      };
    }

    const binding = widget.binding;
    const node = input.nodeById.get(binding.nodeId);
    if (!node) {
      return {
        id: widget.id,
        label,
        binding,
        inputKind: widget.inputKind,
        slider: widget.slider,
        runtimeSessionId: input.runtime?.sessionId ?? null,
        currentValue: '',
        state: 'missing_node' as const,
        reason: `Node ${binding.nodeId} was not found in the current graph.`,
      };
    }

    const blockDetails = input.blockDetailsByType.get(node.blockTypeId);
    const parameterMeta = blockDetails?.parameters.find((parameter) => parameter.name === binding.parameterName);
    const parameterEntry = node.parameters[binding.parameterName];
    // Optional settings can be absent from the graph, but a known catalog must still declare the target.
    if ((blockDetails && !parameterMeta) || (!parameterEntry && (!parameterMeta || parameterMeta.required))) {
      return {
        id: widget.id,
        label,
        binding,
        inputKind: widget.inputKind,
        slider: widget.slider,
        runtimeSessionId: input.runtime?.sessionId ?? null,
        currentValue: '',
        state: 'missing_parameter' as const,
        nodeDisplayName: node.displayName,
        nodeBlockTypeId: node.blockTypeId,
        reason: `Parameter ${binding.parameterName} was not found on node ${node.instanceId}.`,
      };
    }

    const choices = studioPropertyChoices(node.blockTypeId, binding.parameterName, parameterMeta);
    const enumOptions = widget.enumOptions && choices
      ? widget.enumOptions.filter(value => matchingParameterChoice(parameterMeta, choices, value) !== undefined)
      : choices ?? widget.enumOptions;
    const enumLabels = widget.enumLabels;
    if (parameterMeta && !(widget.inputKind === 'enum' && enumOptions?.length) &&
        !getCompatibleControlWidgetInputKinds(parameterMeta).includes(widget.inputKind)) {
      return {
        id: widget.id,
        label,
        binding: widget.binding,
        inputKind: widget.inputKind,
        slider: widget.slider,
        runtimeSessionId: input.runtime?.sessionId ?? null,
        currentValue: parameterEntry?.value ?? parameterMeta?.defaultValue ?? '',
        enumOptions,
        enumLabels,
        state: 'incompatible_widget' as const,
        nodeDisplayName: node.displayName,
        nodeBlockTypeId: node.blockTypeId,
        parameterMeta,
        reason: `Widget input ${widget.inputKind} is not compatible with ${parameterMeta.name} on ${node.blockTypeId}.`,
      };
    }

    const runtimeState = deriveRuntimeState(input.runtime);
    const submitted = input.runtime?.submittedNodeIdentities?.get(node.instanceId);
    if (runtimeState.state === 'ready' && (!submitted || submitted !== node[editorNodeIdentity])) {
      runtimeState.state = 'stale';
      runtimeState.reason = 'This block was not submitted to the running session.';
    }
    const restriction = parameterEntry?.bindingKind === 'expression'
      ? 'Expression · Edit its inputs in Variables.' : runtimeWriteRestriction(parameterMeta);
    return {
      id: widget.id,
      label,
      binding: widget.binding,
      inputKind: widget.inputKind,
      slider: widget.slider,
      runtimeSessionId: input.runtime?.sessionId ?? null,
      expression: parameterEntry?.bindingKind === 'expression',
      currentValue: input.resolvedGraph && parameterEntry?.bindingKind === 'expression'
        ? stringifyResolvedValue(input.resolvedGraph?.parametersByNodeId[node.instanceId]?.[binding.parameterName]?.value)
        : parameterEntry?.value ?? parameterMeta?.defaultValue ?? '',
      enumOptions,
      enumLabels,
      state: restriction && runtimeState.state === 'ready' ? 'restricted' : runtimeState.state,
      nodeDisplayName: node.displayName,
      nodeBlockTypeId: node.blockTypeId,
      parameterMeta,
      reason: restriction ?? runtimeState.reason,
    };
  });
}
