import { describe, expect, it } from 'vitest';
import type { BlockParameterMeta } from '../../lib/api/block-details';
import {
  addControlWidgetToPanels,
  addEmptyControlPanelToPanels,
  buildControlWidgetDraft,
  getControlWidgetTargetLabel,
  getCompatibleControlWidgetInputKinds,
  inferControlWidgetInputKind,
  moveControlWidgetInPanel,
  moveControlWidgetToPanel,
  removeControlWidgetFromPanel,
  removeControlWidgetsBoundToVariable,
  renameControlPanelTitle,
  updateControlWidgetInputKind,
  updateControlWidgetLabel,
  updateControlWidgetSliderConfig,
  updateControlPanelWidgetLayout,
} from './control-panel-authoring';
import type { StudioControlPanelSpec, StudioControlWidgetSpec, StudioPanelSpec } from '../graph-document/model/studio-workspace';
import { collectLayoutPaneIds, EMPTY_LAYOUT_PANEL_ID } from '../graph-document/model/studio-layout';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { deserializeDocumentText, serializeEditorSnapshot } from '../document-file/document-serialization';

function makeParameter(overrides: Partial<BlockParameterMeta> = {}): BlockParameterMeta {
  return {
    name: 'gain',
    label: 'gain',
    mutable: true,
    readOnly: false,
    valueKind: 'scalar',
    valueType: 'float',
    ...overrides,
  };
}

function fixtureWidget(id: string, input: Parameters<typeof buildControlWidgetDraft>[0]): StudioControlWidgetSpec {
  return { id, ...buildControlWidgetDraft(input) };
}

describe('control panel authoring', () => {
  it('saves rearranged controls after a block is renamed and its old instance ID is reused', () => {
    const editor = useEditorStore.getState;
    editor().clearGraph();
    const addBlock = (id: string) => {
      editor().addNodeFromCatalogItem({ blockTypeId: 'test::Source', displayName: 'Source' });
      const { nodes } = editor();
      expect(editor().renameNodeInstanceId(nodes[nodes.length - 1].instanceId, id).ok).toBe(true);
    };
    const addRate = (nodeId: string) => {
      const widget = buildControlWidgetDraft({ nodeId, parameter: makeParameter({ name: 'sample_rate' }) });
      editor().setStudioPanels(addControlWidgetToPanels(editor().studioPanels, { widget }));
      const { widgets } = editor().studioPanels[0] as StudioControlPanelSpec;
      return widgets[widgets.length - 1];
    };
    addBlock('first');
    const original = addRate('first');
    expect(editor().renameNodeInstanceId('first', 'renamed').ok).toBe(true);
    addBlock('first');
    const reused = addRate('first');
    addBlock('extra1');
    const extra1 = addRate('extra1');
    addBlock('extra2');
    const extra2 = addRate('extra2');
    const panel = editor().studioPanels[0] as StudioControlPanelSpec;
    editor().setStudioPanels(updateControlPanelWidgetLayout(editor().studioPanels, panel.id, {
      version: 2,
      root: { kind: 'split', direction: 'column',
        children: panel.widgets.map(({ id }) => ({ kind: 'pane', panelId: id })) },
    }));
    editor().setStudioPanels(moveControlWidgetInPanel(editor().studioPanels, panel.id, extra2.id, 'up'));
    const content = serializeEditorSnapshot(editor().getGraphSnapshot()).content;
    editor().replaceGraph(deserializeDocumentText(content).snapshot);
    const restored = editor().studioPanels[0] as StudioControlPanelSpec;
    expect(new Set(restored.widgets.map(({ id }) => id)).size).toBe(4);
    expect(restored.widgets).toEqual([
      { ...original, binding: { ...original.binding, nodeId: 'renamed' } }, reused, extra2, extra1,
    ]);
    expect(collectLayoutPaneIds(restored.widgetLayout!.root)).toEqual([original.id, reused.id, extra2.id, extra1.id]);
  });

  it('preserves variable control IDs and layouts across rename, name reuse, movement, and repeated saves', () => {
    const editor = useEditorStore.getState;
    editor().clearGraph();
    const first = editor().addVariable({ name: 'rate' });
    const survivor = editor().addVariable({ name: 'other' });
    editor().removeVariable(first);
    const originalVariable = editor().addVariable({ name: 'rate' });
    const addControl = (variableName: string) => {
      editor().setStudioPanels(addControlWidgetToPanels(editor().studioPanels, { widget: buildControlWidgetDraft({ variableName }) }));
      const { widgets } = editor().studioPanels[0] as StudioControlPanelSpec;
      return widgets[widgets.length - 1];
    };
    const original = addControl('rate');
    editor().updateVariable(originalVariable, { name: 'renamed' });
    const reusedVariable = editor().addVariable({ name: 'rate' });
    const reused = addControl('rate');
    const source = editor().studioPanels[0] as StudioControlPanelSpec;
    const target = addEmptyControlPanelToPanels(editor().studioPanels);
    const withLayout = updateControlPanelWidgetLayout(target.panels, target.panelId, {
      version: 2, root: { kind: 'pane', panelId: EMPTY_LAYOUT_PANEL_ID },
    });
    editor().setStudioPanels(moveControlWidgetToPanel(withLayout, {
      sourcePanelId: source.id, targetPanelId: target.panelId, widgetId: original.id,
    }));
    for (let attempt = 0; attempt < 2; attempt++) {
      const before = editor().getGraphSnapshot();
      editor().replaceGraph(deserializeDocumentText(serializeEditorSnapshot(before).content).snapshot);
      expect(editor().studioVariables.map(({ id }) => id)).toEqual([survivor, originalVariable, reusedVariable]);
      expect(new Set([survivor, originalVariable, reusedVariable]).size).toBe(3);
      const [a, b] = editor().studioPanels as StudioControlPanelSpec[];
      expect(a.widgets).toEqual([reused]);
      expect(b.widgets).toEqual([{ ...original, binding: { kind: 'variable', variableName: 'renamed' } }]);
      expect(b.widgetLayout?.root).toEqual({ kind: 'pane', panelId: original.id });
      expect(original.id).not.toBe(reused.id);
    }
  });

  it.each(['same panel', 'separate panels', 'reserved ID'])('rejects invalid widget IDs without layout repair: %s', (caseName) => {
    const editor = useEditorStore.getState;
    editor().clearGraph();
    const widget = fixtureWidget(caseName === 'reserved ID' ? EMPTY_LAYOUT_PANEL_ID : 'widget-a', { variableName: 'rate' });
    const other = { ...widget, binding: { kind: 'variable' as const, variableName: 'gain' } };
    const first: StudioControlPanelSpec = { id: 'first', kind: 'control', visible: true, widgets: [widget] };
    const second: StudioControlPanelSpec = { ...first, id: 'second', widgets: [other] };
    editor().setStudioPanels(caseName === 'separate panels' ? [first, second] :
      caseName === 'same panel' ? [{ ...first, widgets: [widget, other] }] : [first]);
    expect(() => deserializeDocumentText(serializeEditorSnapshot(editor().getGraphSnapshot()).content))
      .toThrow('Control widgets must have unique, non-reserved IDs within the document.');
  });

  it('preserves a dragged arrangement when adding, moving, and removing controls', () => {
    const makeWidget = (name: string) => fixtureWidget(name, { variableName: name, initialValue: 1 });
    const widgets = ['a', 'b', 'c'].map(makeWidget);
    const panel: StudioControlPanelSpec = { id: 'controls', kind: 'control', visible: true, widgets };
    const empty: StudioControlPanelSpec = { id: 'other', kind: 'control', visible: true, widgets: [] };
    const root = {
      kind: 'split' as const, direction: 'row' as const, sizes: [2, 1],
      children: [
        { kind: 'pane' as const, panelId: widgets[1].id },
        { kind: 'split' as const, direction: 'column' as const, children: [
          { kind: 'pane' as const, panelId: widgets[0].id },
          { kind: 'pane' as const, panelId: widgets[2].id },
        ] },
      ],
    };
    const arranged = updateControlPanelWidgetLayout([panel, empty], panel.id, { version: 2, root });
    const added = addControlWidgetToPanels(arranged, { widget: buildControlWidgetDraft({ variableName: 'd' }), targetPanelId: panel.id });
    const newId = (added[0] as StudioControlPanelSpec).widgets[3].id;
    expect((added[0] as StudioControlPanelSpec).widgetLayout?.root).toMatchObject({ children: [root, { panelId: newId }] });
    const moved = moveControlWidgetToPanel(added, { sourcePanelId: panel.id, targetPanelId: empty.id, widgetId: widgets[0].id });
    expect(collectLayoutPaneIds((moved[0] as StudioControlPanelSpec).widgetLayout!.root)).toEqual([widgets[1].id, widgets[2].id, newId]);
    expect((moved[1] as StudioControlPanelSpec).widgets).toEqual([widgets[0]]);
    const removed = removeControlWidgetsBoundToVariable(moved, 'c');
    expect(collectLayoutPaneIds((removed[0] as StudioControlPanelSpec).widgetLayout!.root)).toEqual([widgets[1].id, newId]);
    const last = removeControlWidgetFromPanel(removed, panel.id, widgets[1].id);
    expect(collectLayoutPaneIds((last[0] as StudioControlPanelSpec).widgetLayout!.root)).toEqual([newId]);
  });

  it('moves controls in visual order after they have been tiled', () => {
    const widgets = ['a', 'b', 'c'].map((variableName) => fixtureWidget(variableName, { variableName }));
    const panel: StudioControlPanelSpec = {
      id: 'controls', kind: 'control', visible: true, widgets,
      widgetLayout: { version: 2, root: { kind: 'split', direction: 'row', children: [
        { kind: 'pane', panelId: widgets[2].id },
        { kind: 'pane', panelId: widgets[0].id },
        { kind: 'pane', panelId: widgets[1].id },
      ] } },
    };
    const moved = moveControlWidgetInPanel([panel], panel.id, widgets[0].id, 'up');
    expect(collectLayoutPaneIds((moved[0] as StudioControlPanelSpec).widgetLayout!.root)).toEqual([widgets[0].id, widgets[2].id, widgets[1].id]);
  });

  it('infers control widget kinds from parameter metadata', () => {
    expect(inferControlWidgetInputKind(makeParameter({ valueType: 'bool' }))).toBe('boolean');
    expect(inferControlWidgetInputKind(makeParameter({ valueType: 'float', uiHint: 'slider' }))).toBe('slider');
    expect(
      inferControlWidgetInputKind(
        makeParameter({
          valueKind: 'enum',
          enumChoices: ['a', 'b'],
        }),
      ),
    ).toBe('enum');
    expect(inferControlWidgetInputKind(makeParameter({ valueType: 'float' }))).toBe('number');
    expect(inferControlWidgetInputKind(makeParameter({ valueType: 'string' }))).toBe('text');
  });

  it('creates an empty control panel', () => {
    const created = addEmptyControlPanelToPanels([], 'Live Controls');

    expect(created.panelId).toMatch(/^panel-/);
    expect(created.panels).toEqual([
      {
        id: created.panelId,
        kind: 'control',
        title: 'Live Controls',
        visible: true,
        previewOnCanvas: false,
        widgets: [],
      },
    ]);
  });

  it('builds a control widget bound directly to node and parameter', () => {
    expect(buildControlWidgetDraft({ nodeId: 'node-a', parameter: makeParameter() })).toEqual({
      kind: 'parameter',
      binding: {
        kind: 'parameter',
        nodeId: 'node-a',
        parameterName: 'gain',
      },
      label: 'gain',
      inputKind: 'number',
    });
  });

  it('builds a control widget bound directly to a variable', () => {
    expect(
      buildControlWidgetDraft({
        variableName: 'center_freq',
        label: 'Center Frequency',
        inputKind: 'number',
        initialValue: 100,
      }),
    ).toEqual({
      kind: 'parameter',
      binding: {
        kind: 'variable',
        variableName: 'center_freq',
      },
      label: 'Center Frequency',
      inputKind: 'number',
    });
    expect(getControlWidgetTargetLabel(buildControlWidgetDraft({
      variableName: 'center_freq',
      inputKind: 'number',
      initialValue: 100,
    }))).toBe('Variable');
  });

  it('appends a widget to an existing control panel or creates one', () => {
    const widget = buildControlWidgetDraft({ nodeId: 'node-a', parameter: makeParameter() });
    const panels: StudioPanelSpec[] = [
      {
        id: 'panel-a',
        nodeId: 'node-a',
        kind: 'series',
        visualizationId: 'builtin.series',
        visible: true,
        previewOnCanvas: false,
      },
      {
        id: 'control-panel-1',
        kind: 'control',
        title: 'Controls',
        visible: true,
        widgets: [],
      },
    ];

    const nextPanels = addControlWidgetToPanels(panels, {
      widget,
      targetPanelId: 'control-panel-1',
    });

    expect(nextPanels).toHaveLength(2);
    expect(nextPanels[1]).toMatchObject({
      id: 'control-panel-1',
      kind: 'control',
      widgets: [{ ...widget, id: expect.any(String) }],
    });

    const createdPanels = addControlWidgetToPanels([panels[0]], {
      widget,
    });

    expect(createdPanels).toHaveLength(2);
    expect(createdPanels[1]).toMatchObject({
      kind: 'control',
      title: 'Controls',
      widgets: [{ ...widget, id: expect.any(String) }],
    });
  });

  it('supports editing and cleanup of control panels and widgets', () => {
    const widgetA = fixtureWidget('widget-a', { nodeId: 'node-a', parameter: makeParameter({ name: 'gain' }) });
    const widgetB = fixtureWidget('widget-b', { nodeId: 'node-b', parameter: makeParameter({ name: 'mix' }) });
    const panels: StudioPanelSpec[] = [
      {
        id: 'control-panel-1',
        kind: 'control',
        title: 'Controls',
        visible: true,
        widgets: [widgetA, widgetB],
      },
    ];

    const renamedPanels = renameControlPanelTitle(panels, 'control-panel-1', 'Live Controls');
    expect(renamedPanels[0]).toMatchObject({ title: 'Live Controls' });

    const relabeledPanels = updateControlWidgetLabel(panels, 'control-panel-1', widgetA.id, 'Gain Amount');
    expect(relabeledPanels[0]).toMatchObject({
      widgets: [{ ...widgetA, label: 'Gain Amount' }, widgetB],
    });

    const retypedPanels = updateControlWidgetInputKind(panels, 'control-panel-1', widgetA.id, 'text');
    expect(retypedPanels[0]).toMatchObject({
      widgets: [{ ...widgetA, inputKind: 'text' }, widgetB],
    });

    const sliderPanels = updateControlWidgetSliderConfig(panels, 'control-panel-1', widgetA.id, {
      min: 0,
      max: 1,
      step: 0.05,
    });
    expect(sliderPanels[0]).toMatchObject({
      widgets: [{ ...widgetA, slider: { min: 0, max: 1, step: 0.05 } }, widgetB],
    });

    const reorderedPanels = moveControlWidgetInPanel(panels, 'control-panel-1', widgetB.id, 'up');
    expect(reorderedPanels[0]?.kind).toBe('control');
    expect((reorderedPanels[0] as Extract<StudioPanelSpec, { kind: 'control' }>).widgets[0]).toEqual(widgetB);

    const removedPanels = removeControlWidgetFromPanel(panels, 'control-panel-1', widgetA.id);
    expect((removedPanels[0] as Extract<StudioPanelSpec, { kind: 'control' }>).widgets).toEqual([widgetB]);

    const movedPanels = moveControlWidgetToPanel(
      [
        {
          id: 'control-panel-1',
          kind: 'control',
          title: 'Controls',
          visible: true,
          widgets: [widgetA],
        },
        {
          id: 'control-panel-2',
          kind: 'control',
          title: 'Secondary',
          visible: true,
          widgets: [widgetB],
        },
      ],
      {
        sourcePanelId: 'control-panel-1',
        targetPanelId: 'control-panel-2',
        widgetId: widgetA.id,
      },
    );
    expect((movedPanels[0] as Extract<StudioPanelSpec, { kind: 'control' }>).widgets).toEqual([]);
    expect((movedPanels[1] as Extract<StudioPanelSpec, { kind: 'control' }>).widgets).toEqual([widgetB, widgetA]);

    const variableWidget = fixtureWidget('widget-c', {
      variableName: 'center_freq',
      label: 'Center',
      inputKind: 'number',
      initialValue: 100,
    });
    const scrubbedPanels = removeControlWidgetsBoundToVariable(
      [
        {
          id: 'control-panel-1',
          kind: 'control',
          title: 'Controls',
          visible: true,
          widgets: [widgetA, variableWidget],
        },
      ],
      'center_freq',
    );
    expect((scrubbedPanels[0] as Extract<StudioPanelSpec, { kind: 'control' }>).widgets).toEqual([widgetA]);

    expect(getCompatibleControlWidgetInputKinds(makeParameter({ valueType: 'bool' }))).toEqual(['text', 'boolean']);
    expect(getCompatibleControlWidgetInputKinds(makeParameter({ valueType: 'float' }))).toEqual(['text', 'number', 'slider']);
  });
});

describe('collection control widgets', () => {
  it.each(['float64_vector', 'bool_vector', 'std::vector<double>', 'gr::Tensor<float>'])
    ('uses list text rather than scalar controls for %s', (valueType) => {
      const parameter = makeParameter({ valueType, uiHint: 'slider' });
      expect(inferControlWidgetInputKind(parameter)).toBe('text');
      expect(getCompatibleControlWidgetInputKinds(parameter)).toEqual(['text']);
    });

  it('honors an explicit collection flag', () => {
    expect(inferControlWidgetInputKind(makeParameter({ isCollectionLike: true }))).toBe('text');
  });
});
