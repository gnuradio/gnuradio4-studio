import { afterEach, expect, it, vi } from 'vitest';
import { getBlockDetails } from '../../../lib/api/block-details';
import { getBlocks } from '../../../lib/api/blocksApi';
import { deserializeDocumentText, serializeEditorSnapshot } from '../../document-file/document-serialization';
import { toGrctrlContentSubmission } from '../../runtime-submission/model/toGrctrlPayload';
import { editorGraphFromDocument } from './toEditor';

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  { blockType: 'qa::ConstructionRecorder', value: 'configured', type: 'string' },
  { blockType: 'qa::GainRecipe', value: 7, type: 'int32' },
])('round-trips a declared ui_constraints setting on $blockType', async ({ blockType, value, type }) => {
  const position = { x: 11, y: -3 };
  const blockMetadata = { layout: { panel: 'left' } };
  const document = {
    format: 'gr4-studio.graph',
    version: 2,
    metadata: { name: 'probe' },
    graph: {
      nodes: [
        {
          id: 'node',
          blockType,
          position,
          meta_information: blockMetadata,
          parameters: { ui_constraints: { kind: 'literal', value } },
        },
      ],
      edges: [],
    },
  };

  // Open, edit, save and reopen before any catalog request.
  const parsed = deserializeDocumentText(JSON.stringify(document)).document;
  const editor = editorGraphFromDocument(parsed);
  editor.nodes[0].position.x += 5;
  const saved = serializeEditorSnapshot(editor);
  const reopened = deserializeDocumentText(saved.content).document;
  const node = reopened.graph.nodes[0];
  expect(node.position).toEqual({ x: 16, y: -3 });
  expect(node.meta_information).toEqual(blockMetadata);
  expect(node.parameters.ui_constraints).toEqual({ kind: 'literal', value });
  expect(toGrctrlContentSubmission(reopened).content).toContain('ui_constraints: ' + value);

  const dto = {
    id: blockType,
    name: blockType,
    parameters: [{ name: 'ui_constraints', type, default: type === 'string' ? '' : 0 }],
  };
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json([dto]))
    .mockResolvedValueOnce(Response.json(dto)));
  const [summary] = await getBlocks();
  const details = await getBlockDetails(blockType);
  expect(summary.parameters.map((param) => param.name)).toContain('ui_constraints');
  expect(details.parameters.map((param) => param.name)).toContain('ui_constraints');
  const options = { blockDetailsByType: new Map([[blockType, details]]) };
  for (const graph of [parsed, reopened]) {
    const { content } = toGrctrlContentSubmission(graph, options);
    expect(content.split('\n')).toContain('      ui_constraints: ' + JSON.stringify(value));
    expect(content).toContain('meta_information: {"layout": {"panel": "left"}}');
    expect(content).not.toContain('position:');
  }
});
