import { isWideInteger, parameterChoices } from '../block-properties/parameter-presentation';
import { runtimeWriteRestriction } from '../inspector/runtime-settings-model';
import { isCollectionParameter, type BlockParameterMeta } from '../../lib/api/block-details';
import type { JsonPrimitive } from '../variables/model/types';
import { allocateWorkspaceId } from '../graph-document/model/studio-workspace';
import type {
  StudioControlPanelSpec,
  StudioControlWidgetInputKind,
  StudioControlWidgetSliderConfig,
  StudioControlWidgetSpec,
  StudioControlWidgetBinding,
  StudioPanelSpec,
  StudioLayoutSpec,
} from '../graph-document/model/studio-workspace';
import { applySplitDropToLayout, collectLayoutPaneIds, normalizeStudioLayoutSpec } from '../graph-document/model/studio-layout';

function withControlWidgets(panel: StudioControlPanelSpec, widgets: StudioControlWidgetSpec[]): StudioControlPanelSpec {
  return {
    ...panel,
    widgets,
    ...(panel.widgetLayout
      ? { widgetLayout: normalizeStudioLayoutSpec(panel.widgetLayout, widgets.map((widget) => widget.id)) }
      : {}),
  };
}

function isNumericTypeName(valueType?: string): boolean {
  const normalized = (valueType ?? '').trim().toLowerCase();
  return (
    normalized.includes('int') ||
    normalized.includes('float') ||
    normalized.includes('double') ||
    normalized.includes('number') ||
    normalized.includes('real') ||
    normalized.includes('complex') ||
    normalized.includes('sample')
  );
}

function isBooleanTypeName(valueType?: string): boolean {
  return (valueType ?? '').trim().toLowerCase().includes('bool');
}

export function isControlWidgetParameterTarget(parameter: BlockParameterMeta): boolean {
  return !runtimeWriteRestriction(parameter);
}

export function getControlWidgetTargetLabel(widget: { binding: StudioControlWidgetBinding }): string {
  return widget.binding.kind === 'parameter' ? 'Block parameter' : 'Variable';
}

function inferVariableInputKind(value: JsonPrimitive | undefined): StudioControlWidgetInputKind {
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (typeof value === 'number') {
    return 'number';
  }
  return 'text';
}

export function inferControlWidgetInputKind(parameter: BlockParameterMeta): StudioControlWidgetInputKind {
  if (isCollectionParameter(parameter)) {
    return 'text';
  }

  if (parameter.valueKind === 'enum' || Boolean(parameterChoices(parameter)?.length)) {
    return 'enum';
  }

  if (isWideInteger(parameter)) return 'text';

  if (isBooleanTypeName(parameter.valueType)) {
    return 'boolean';
  }

  if (isNumericTypeName(parameter.valueType)) {
    return 'number';
  }

  return 'text';
}

export function getCompatibleControlWidgetInputKinds(
  parameter: BlockParameterMeta,
): StudioControlWidgetInputKind[] {
  const kinds: StudioControlWidgetInputKind[] = ['text'];
  if (isCollectionParameter(parameter)) {
    return kinds;
  }

  if (parameter.valueKind === 'enum' || Boolean(parameterChoices(parameter)?.length)) {
    kinds.push('enum');
  }

  if (isBooleanTypeName(parameter.valueType)) {
    kinds.push('boolean');
  }

  if (isNumericTypeName(parameter.valueType)) {
    kinds.push('number');
    if (!isWideInteger(parameter)) kinds.push('slider');
  }

  return kinds;
}

export function buildControlWidgetDraft(
  input:
    | {
        nodeId: string;
        parameter: BlockParameterMeta;
      }
    | {
        variableName: string;
        label?: string;
        inputKind?: StudioControlWidgetInputKind;
        initialValue?: JsonPrimitive;
      },
): Omit<StudioControlWidgetSpec, 'id'> {
  if ('nodeId' in input) {
    return {
      kind: 'parameter',
      binding: {
        kind: 'parameter',
        nodeId: input.nodeId,
        parameterName: input.parameter.name,
      },
      label: input.parameter.name,
      inputKind: inferControlWidgetInputKind(input.parameter),
    };
  }

  return {
    kind: 'parameter',
    binding: {
      kind: 'variable',
      variableName: input.variableName,
    },
    label: input.label?.trim() || input.variableName,
    inputKind: input.inputKind ?? inferVariableInputKind(input.initialValue),
  };
}

function createControlPanelSpec(input: {
  panelId: string;
  title?: string;
  widget: StudioControlWidgetSpec;
}): StudioControlPanelSpec {
  return {
    id: input.panelId,
    kind: 'control',
    title: input.title?.trim() || 'Controls',
    visible: true,
    previewOnCanvas: false,
    widgets: [input.widget],
  };
}

export function createEmptyControlPanelSpec(input: { panelId: string; title?: string }): StudioControlPanelSpec {
  return {
    id: input.panelId,
    kind: 'control',
    title: input.title?.trim() || 'Controls',
    visible: true,
    previewOnCanvas: false,
    widgets: [],
  };
}

export function addEmptyControlPanelToPanels(
  panels: readonly StudioPanelSpec[] | undefined,
  title?: string,
): { panels: StudioPanelSpec[]; panelId: string } {
  const currentPanels = [...(panels ?? [])];
  const panelId = allocateWorkspaceId('panel', currentPanels);
  return {
    panelId,
    panels: [...currentPanels, createEmptyControlPanelSpec({ panelId, title })],
  };
}

// A panel can expose a setting also used in a different panel or tab.
export function appendPanelControls(panels: readonly StudioPanelSpec[], panelId: string,
  controls: readonly Omit<StudioControlWidgetSpec, 'id'>[]): StudioPanelSpec[] {
  const used = panels.flatMap(panel => panel.kind === 'control' ? panel.widgets : []);
  const additions = controls.map(control => {
    const widget = { ...control, id: allocateWorkspaceId('control-widget', used) };
    used.push(widget);
    return widget;
  });
  return panels.map(panel => panel.kind === 'control' && panel.id === panelId
    ? withControlWidgets(panel, [...panel.widgets, ...additions]) : panel);
}

export function addControlWidgetToPanels(
  panels: readonly StudioPanelSpec[] | undefined,
  input: {
    widget: Omit<StudioControlWidgetSpec, 'id'>;
    targetPanelId?: string;
  },
): StudioPanelSpec[] {
  const currentPanels = [...(panels ?? [])];
  const controlPanels = currentPanels.filter((panel): panel is StudioControlPanelSpec => panel.kind === 'control');
  const existingWidgets = controlPanels.flatMap(panel => panel.widgets);
  const existingBindings = new Set(existingWidgets.map(widget =>
    widget.binding.kind === 'parameter'
      ? `parameter:${widget.binding.nodeId}:${widget.binding.parameterName}`
      : `variable:${widget.binding.variableName}`));
  const widgetBindingKey =
    input.widget.binding.kind === 'parameter'
      ? `parameter:${input.widget.binding.nodeId}:${input.widget.binding.parameterName}`
      : `variable:${input.widget.binding.variableName}`;
  if (existingBindings.has(widgetBindingKey)) {
    return currentPanels;
  }

  const targetId = input.targetPanelId ?? controlPanels[controlPanels.length - 1]?.id;
  if (targetId && controlPanels.some(panel => panel.id === targetId)) {
    return appendPanelControls(currentPanels, targetId, [input.widget]);
  }

  const widget = { ...input.widget, id: allocateWorkspaceId('control-widget', existingWidgets) };
  const panelId = allocateWorkspaceId('panel', currentPanels);
  return [...currentPanels, createControlPanelSpec({ panelId, widget })];
}

export function moveControlWidgetToPanel(
  panels: readonly StudioPanelSpec[] | undefined,
  input: {
    sourcePanelId: string;
    targetPanelId: string;
    widgetId: string;
  },
): StudioPanelSpec[] {
  if (input.sourcePanelId === input.targetPanelId) {
    return [...(panels ?? [])];
  }

  const currentPanels = [...(panels ?? [])];
  const sourceIndex = currentPanels.findIndex(
    (panel) => panel.kind === 'control' && panel.id === input.sourcePanelId,
  );
  const targetIndex = currentPanels.findIndex(
    (panel) => panel.kind === 'control' && panel.id === input.targetPanelId,
  );
  if (sourceIndex < 0 || targetIndex < 0) {
    return currentPanels;
  }

  const sourcePanel = currentPanels[sourceIndex];
  const targetPanel = currentPanels[targetIndex];
  if (sourcePanel.kind !== 'control' || targetPanel.kind !== 'control') {
    return currentPanels;
  }

  const widget = sourcePanel.widgets.find((entry) => entry.id === input.widgetId);
  if (!widget || targetPanel.widgets.some(entry => entry.id === widget.id)) {
    return currentPanels;
  }

  const nextSourceWidgets = sourcePanel.widgets.filter((entry) => entry.id !== input.widgetId);
  const nextTargetWidgets = [...targetPanel.widgets, widget];
  const nextPanels = [...currentPanels];
  nextPanels[sourceIndex] = withControlWidgets(sourcePanel, nextSourceWidgets);
  nextPanels[targetIndex] = withControlWidgets(targetPanel, nextTargetWidgets);
  return nextPanels;
}

export function renameControlPanelTitle(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  title: string,
): StudioPanelSpec[] {
  const nextTitle = title.trim();
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control' || panel.id !== panelId) {
      return panel;
    }

    return {
      ...panel,
      title: nextTitle || undefined,
    };
  });
}

export function updateControlPanelWidgetLayout(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  layout: StudioLayoutSpec,
): StudioPanelSpec[] {
  return (panels ?? []).map((panel) =>
    panel.kind === 'control' && panel.id === panelId
      ? { ...panel, widgetLayout: normalizeStudioLayoutSpec(layout, panel.widgets.map((widget) => widget.id)) }
      : panel,
  );
}

export function updateControlWidgetLabel(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  widgetId: string,
  label: string,
): StudioPanelSpec[] {
  const nextLabel = label.trim();
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control' || panel.id !== panelId) {
      return panel;
    }

    return {
      ...panel,
      widgets: panel.widgets.map((widget) =>
        widget.id === widgetId
          ? {
              ...widget,
              label: nextLabel || undefined,
            }
          : widget,
      ),
    };
  });
}

export function updateControlWidgetInputKind(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  widgetId: string,
  inputKind: StudioControlWidgetInputKind,
): StudioPanelSpec[] {
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control' || panel.id !== panelId) {
      return panel;
    }

    return {
      ...panel,
      widgets: panel.widgets.map((widget) =>
        widget.id === widgetId
          ? {
              ...widget,
              inputKind,
            }
          : widget,
      ),
    };
  });
}

export function updateControlWidgetSliderConfig(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  widgetId: string,
  slider: StudioControlWidgetSliderConfig,
): StudioPanelSpec[] {
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control' || panel.id !== panelId) {
      return panel;
    }

    return {
      ...panel,
      widgets: panel.widgets.map((widget) =>
        widget.id === widgetId
          ? {
              ...widget,
              slider,
            }
          : widget,
      ),
    };
  });
}

export function removeControlWidgetFromPanel(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  widgetId: string,
): StudioPanelSpec[] {
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control' || panel.id !== panelId) {
      return panel;
    }

    return withControlWidgets(panel, panel.widgets.filter((widget) => widget.id !== widgetId));
  });
}

export function removeControlWidgetsBoundToVariable(
  panels: readonly StudioPanelSpec[] | undefined,
  variableName: string,
): StudioPanelSpec[] {
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control') {
      return panel;
    }

    return withControlWidgets(panel, panel.widgets.filter(
      (widget) => widget.binding.kind !== 'variable' || widget.binding.variableName !== variableName,
    ));
  });
}

export function moveControlWidgetInPanel(
  panels: readonly StudioPanelSpec[] | undefined,
  panelId: string,
  widgetId: string,
  direction: 'up' | 'down',
): StudioPanelSpec[] {
  return (panels ?? []).map((panel) => {
    if (panel.kind !== 'control' || panel.id !== panelId) {
      return panel;
    }

    const widgetIds = panel.widgetLayout
      ? collectLayoutPaneIds(normalizeStudioLayoutSpec(panel.widgetLayout, panel.widgets.map((widget) => widget.id)).root)
      : panel.widgets.map((widget) => widget.id);
    const index = widgetIds.indexOf(widgetId);
    if (index < 0) {
      return panel;
    }

    const nextIndex = direction === 'up' ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= widgetIds.length) {
      return panel;
    }

    const nextWidgetIds = [...widgetIds];
    [nextWidgetIds[index], nextWidgetIds[nextIndex]] = [nextWidgetIds[nextIndex], nextWidgetIds[index]];
    return {
      ...panel,
      widgets: nextWidgetIds.map((id) => panel.widgets.find((widget) => widget.id === id)!),
      ...(panel.widgetLayout ? {
        widgetLayout: applySplitDropToLayout(panel.widgetLayout, widgetId, widgetIds[nextIndex], direction === 'up' ? 'top' : 'bottom', widgetIds),
      } : {}),
    };
  });
}
