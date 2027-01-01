import { defaultStream } from '../runtime/producer-contracts';
import type { BlockCatalogItem } from '../../../lib/api/blocks';
import type { BlockDetails } from '../../../lib/api/block-details';
import type {
  EditorCatalogBlock,
  EditorGraphNode,
  EditorNodeParameterDrafts,
  GraphPoint,
} from './types';
import { DEFAULT_NODE_EXECUTION_MODE } from './node-execution';
import { DEFAULT_NODE_ROTATION } from './node-rotation';
import { getStudioEditorBlockInitialParameters, isStudioEditorOnlyBlockType } from './virtual-routing';

export function catalogInstancePrefix(blockTypeId: string): string {
  return blockTypeId.replace(/[^a-zA-Z0-9_]/g, '_') + '_';
}

export function toEditorCatalogBlock(block: BlockCatalogItem): EditorCatalogBlock {
  return {
    blockTypeId: block.blockTypeId,
    displayName: block.displayName,
    category: block.category,
    description: block.description,
  };
}

export function getNextNodePosition(index: number): GraphPoint {
  const column = index % 4;
  const row = Math.floor(index / 4);
  const staggerOffset = (index % 3) * 14;

  return {
    x: 70 + column * 220 + staggerOffset,
    y: 80 + row * 140 + staggerOffset,
  };
}

export function createEditorNode(
  catalogBlock: EditorCatalogBlock,
  nodeSequence: number,
  position: GraphPoint,
): EditorGraphNode {
  const instanceId = catalogInstancePrefix(catalogBlock.blockTypeId) + nodeSequence;

  return {
    instanceId,
    stream: defaultStream(catalogBlock.blockTypeId),
    blockTypeId: catalogBlock.blockTypeId,
    displayName: catalogBlock.displayName,
    category: catalogBlock.category,
    executionMode: DEFAULT_NODE_EXECUTION_MODE,
    rotation: DEFAULT_NODE_ROTATION,
    parameters: isStudioEditorOnlyBlockType(catalogBlock.blockTypeId)
      ? getStudioEditorBlockInitialParameters(catalogBlock.blockTypeId)
      : {},
    position,
  };
}

export function buildInitialParameterDrafts(
  blockDetails: BlockDetails, persisted: EditorNodeParameterDrafts = {},
): EditorNodeParameterDrafts {
  const drafts = { ...persisted };
  for (const { name, defaultValue, required, declaredType, valueType } of blockDetails.parameters) {
    const saved = persisted[name];
    if (!required && defaultValue === undefined) {
      // Migrate old blank placeholders only where empty text cannot be a value.
      if (declaredType !== 'str' && valueType !== 'string' && saved?.bindingKind === 'literal' && saved.value === '') {
        delete drafts[name];
      }
      continue;
    }
    drafts[name] = saved ?? { value: defaultValue ?? '', bindingKind: 'literal' };
  }
  return drafts;
}

export function createEdgeId(
  sourceInstanceId: string,
  targetInstanceId: string,
  sourcePort?: string,
  targetPort?: string,
): string {
  const sourceSegment = sourcePort ? `${sourceInstanceId}:${sourcePort}` : sourceInstanceId;
  const targetSegment = targetPort ? `${targetInstanceId}:${targetPort}` : targetInstanceId;
  return `${sourceSegment}->${targetSegment}`;
}
