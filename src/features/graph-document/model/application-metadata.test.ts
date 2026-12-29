import { expect, it } from 'vitest';
import { parseGraphDocument } from './schema';
import { editorGraphFromDocument } from './toEditor';
import { graphDocumentFromEditor } from './fromEditor';
import { toGrctrlContentSubmission } from '../../runtime-submission/model/toGrctrlPayload';
import { buildInitialParameterDrafts } from '../../graph-editor/model/nodeFactory';

it('preserves opaque block metadata through a document edit and graph export', () => {
  const metadata = { description: 'private', 'gr:port_schema': { version: 99 }, chain: { mode: 'iq', ports: [0, 1], taps: true } };
  const document = parseGraphDocument({
    format: 'gr4-studio.graph', version: 1, metadata: { name: 'chain' },
    graph: { nodes: [{ id: 'node', blockType: 'gr::blocks::basic::Selector<float32>', position: { x: 0, y: 0 }, parameters: {}, meta_information: metadata }], edges: [] },
  });
  const editor = editorGraphFromDocument(document);
  editor.nodes[0].position.x = 4;
  const saved = parseGraphDocument(JSON.parse(JSON.stringify(graphDocumentFromEditor(editor))));
  expect(saved.graph.nodes[0].meta_information).toEqual(metadata);
  const yaml = toGrctrlContentSubmission(saved).content;
  expect(yaml).toContain('meta_information: {"description": "private", "gr:port_schema": {"version": 99}, "chain": {"mode": "iq", "ports": [0, 1], "taps": true}}');
  expect(saved.graph.nodes[0].parameters).toEqual({});
});

it('leaves unavailable defaults out of newly authored parameters', () => {
  const drafts = buildInitialParameterDrafts({
    blockTypeId: 'type', displayName: 'type', inputPorts: [], outputPorts: [],
    parameters: [
      { name: 'unavailable', label: 'Unavailable', mutable: true, readOnly: false, valueKind: 'scalar' },
      { name: 'empty', label: 'Empty', mutable: true, readOnly: false, valueKind: 'scalar', defaultValue: '' },
      { name: 'flag', label: 'Flag', mutable: true, readOnly: false, valueKind: 'scalar', defaultValue: 'false' },
      { name: 'available', label: 'Available', mutable: true, readOnly: false, valueKind: 'scalar', defaultValue: '0' },
    ],
  });
  expect(drafts).toEqual({
    available: { value: '0', bindingKind: 'literal' },
    empty: { value: '', bindingKind: 'literal' },
    flag: { value: 'false', bindingKind: 'literal' },
  });
});

it('keeps explicit empty text when reopening settings without a declared default', () => {
  const saved = { label: { value: '', bindingKind: 'literal' as const } };
  const drafts = buildInitialParameterDrafts({
    blockTypeId: 'type', displayName: 'type', inputPorts: [], outputPorts: [],
    parameters: [
      { name: 'label', label: 'Label', mutable: true, readOnly: false, valueKind: 'scalar', declaredType: 'str' },
      { name: 'other', label: 'Other', mutable: true, readOnly: false, valueKind: 'scalar', valueType: 'string' },
    ],
  }, saved);
  expect(drafts).toEqual(saved);
});
