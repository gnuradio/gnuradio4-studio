import { describe, expect, it } from 'vitest';
import { parseGraphDocument } from './schema';
import { editorGraphFromDocument } from './toEditor';
import { serializeEditorSnapshot } from '../../document-file/document-serialization';

describe('graph document schema split-tree layout', () => {
  it('parses valid v2 split tree layouts', () => {
    const document = parseGraphDocument({
      format: 'gr4-studio.graph',
      version: 2,
      metadata: {
        name: 'Graph',
        studio: {
          panels: [
            {
              id: 'panel-a',
              nodeId: 'node-a',
              kind: 'series',
              visualizationId: 'builtin.series',
              visible: true,
              previewOnCanvas: false,
            },
            {
              id: 'panel-b',
              nodeId: 'node-b',
              kind: 'image',
              visualizationId: 'builtin.image',
              visible: true,
              previewOnCanvas: false,
            },
          ],
          layout: {
            version: 2,
            root: {
              kind: 'split',
              direction: 'row',
              children: [
                { kind: 'pane', panelId: 'panel-a' },
                { kind: 'pane', panelId: 'panel-b' },
              ],
              sizes: [1, 1],
            },
            activePanelId: 'panel-a',
          },
        },
      },
      graph: {
        nodes: [],
        edges: [],
      },
    });

    expect(document.metadata.studio?.layout?.version).toBe(2);
  });

  it('rejects unknown or repeated layout pane IDs without repairing them', () => {
    for (const panelId of ['missing', 'panel-a']) {
      expect(() => parseGraphDocument({
        format: 'gr4-studio.graph', version: 2,
        graph: { nodes: [], edges: [] },
        metadata: { name: 'Graph', studio: {
          panels: [{ id: 'panel-a', nodeId: 'node-a', kind: 'series', visible: true, visualizationId: 'builtin.series' }],
          layout: { version: 2, root: { kind: 'split', direction: 'column',
            children: [{ kind: 'pane', panelId: 'panel-a' }, { kind: 'pane', panelId }],
          } },
        } },
      })).toThrow(/Layout panes must reference distinct saved IDs/);
    }
  });

  it('parses control panels and widget bindings without loss', () => {
    const document = parseGraphDocument({
      format: 'gr4-studio.graph',
      version: 2,
      metadata: {
        name: 'Graph',
        studio: {
          panels: [
            {
              id: 'panel-control',
              kind: 'control',
              title: 'Controls',
              visible: true,
              widgets: [
                {
                  id: 'gain',
                  kind: 'parameter',
                  label: 'Gain',
                  inputKind: 'number',
                  binding: {
                    kind: 'parameter',
                    nodeId: 'node-a',
                    parameterName: 'gain',
                  },
                  mode: 'staged',
                },
              ],
            },
          ],
          layout: {
            version: 2,
            root: {
              kind: 'pane',
              panelId: 'panel-control',
            },
            activePanelId: 'panel-control',
          },
        },
      },
      graph: {
        nodes: [],
        edges: [],
      },
    });

    expect(document.metadata.studio?.panels).toEqual([
      {
        id: 'panel-control',
        kind: 'control',
        title: 'Controls',
        visible: true,
        widgets: [
          {
            id: 'gain',
            kind: 'parameter',
            label: 'Gain',
            inputKind: 'number',
            binding: {
              kind: 'parameter',
              nodeId: 'node-a',
              parameterName: 'gain',
            },
            mode: 'staged',
          },
        ],
      },
    ]);
    expect(document.metadata.studio?.layout).toEqual({
      version: 2,
      root: {
        kind: 'pane',
        panelId: 'panel-control',
      },
      activePanelId: 'panel-control',
    });
  });

  it('parses node execution modes on graph nodes', () => {
    const document = parseGraphDocument({
      format: 'gr4-studio.graph',
      version: 2,
      metadata: {
        name: 'Graph',
      },
      graph: {
        nodes: [
          {
            id: 'node-a',
            blockType: 'test.block',
            title: 'Node A',
            executionMode: 'disabled',
            position: { x: 1, y: 2 },
            parameters: {},
          },
        ],
        edges: [],
      },
    });

    expect(document.graph.nodes[0].executionMode).toBe('disabled');
  });

  it('parses node rotations on graph nodes', () => {
    const document = parseGraphDocument({
      format: 'gr4-studio.graph',
      version: 2,
      metadata: {
        name: 'Graph',
      },
      graph: {
        nodes: [
          {
            id: 'node-a',
            blockType: 'test.block',
            title: 'Node A',
            rotation: 270,
            position: { x: 1, y: 2 },
            parameters: {},
          },
        ],
        edges: [],
      },
    });

    expect(document.graph.nodes[0].rotation).toBe(270);
  });
});

describe('canonical graph document', () => {
  const empty = { format: 'gr4-studio.graph', version: 2, metadata: { name: 'Graph' }, graph: { nodes: [], edges: [] } };

  it('accepts and writes version 2, and rejects unsupported versions and invalid headers', () => {
    const document = parseGraphDocument(empty);
    expect(serializeEditorSnapshot(editorGraphFromDocument(document)).document.version).toBe(2);
    for (const version of [1, 99]) {
      expect(() => parseGraphDocument({ ...empty, version }))
        .toThrow(new RegExp(`Unsupported graph document version: ${version}.*version 2`));
    }
    for (const version of [undefined, '2', null]) {
      expect(() => parseGraphDocument({ ...empty, version })).toThrow(/version/);
    }
    expect(() => parseGraphDocument({ ...empty, format: 'gr4c' })).toThrow(/Unsupported graph document format/);
  });

  it('preserves typed literals and expressions and rejects the old expression field', () => {
    const fixture = (parameters: Record<string, unknown>) => ({
      ...empty,
      graph: { nodes: [{ id: 'node', blockType: 'test::Block', position: { x: 0, y: 0 }, parameters }], edges: [] },
    });
    const parameters = {
      text: { kind: 'literal', value: 'true' },
      rate: { kind: 'literal', value: 48000 },
      active: { kind: 'literal', value: false },
      missing: { kind: 'literal', value: null },
      gain: { kind: 'expression', expr: 'rate * 2' },
    };
    const doc = parseGraphDocument(fixture(parameters));
    const saved = serializeEditorSnapshot(editorGraphFromDocument(doc));
    expect(saved.document.graph.nodes[0].parameters).toEqual(parameters);
    expect(() => parseGraphDocument(fixture({ rate: { kind: 'expression', value: '48000' } }))).toThrow(/parameters.rate/);
  });
});
