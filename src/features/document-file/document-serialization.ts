import { graphDocumentFromEditor } from '../graph-document/model/fromEditor';
import { parseGraphDocument } from '../graph-document/model/schema';
import { editorGraphFromDocument } from '../graph-document/model/toEditor';
import { GRAPH_DOCUMENT_FORMAT, GRAPH_DOCUMENT_VERSION, type GraphDocument } from '../graph-document/model/types';
import type { EditorSnapshot } from '../graph-tabs/store/graphTabsStore';

export const STUDIO_DOCUMENT_FORMAT = `${GRAPH_DOCUMENT_FORMAT}@${GRAPH_DOCUMENT_VERSION}`;
export const STUDIO_DOCUMENT_EXTENSION = '.gr4s';
export const STUDIO_UNTITLED_NAME = `Untitled${STUDIO_DOCUMENT_EXTENSION}`;

export type SerializedStudioDocument = {
  document: GraphDocument;
  content: string;
  contentHash: string;
  documentFormat: string;
};

function hashContent(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function serializeEditorSnapshot(snapshot: EditorSnapshot): SerializedStudioDocument {
  const document = graphDocumentFromEditor(snapshot);
  const content = JSON.stringify(document, null, 2);

  return {
    document,
    content,
    contentHash: hashContent(content),
    documentFormat: `${document.format}@${document.version}`,
  };
}

export function deserializeDocumentText(content: string, displayName?: string): SerializedStudioDocument & { snapshot: EditorSnapshot } {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new Error('Failed to parse/open file: invalid JSON content.');
  }

  const snapshot = editorGraphFromDocument(parseGraphDocument(raw));
  if (displayName !== undefined) snapshot.metadata.name = displayName;
  return { ...serializeEditorSnapshot(snapshot), snapshot };
}
