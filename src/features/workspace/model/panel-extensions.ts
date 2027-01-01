import type { z } from 'zod';
import type { panelDefinition } from '../../../../sdk/extension-manifest';

export type ExtensionDefinition = z.infer<typeof panelDefinition> & { key: string; url: string; sha256: string };

let definitions: readonly ExtensionDefinition[] = [];

export function installPanelExtensions(panels: readonly ExtensionDefinition[]) {
  definitions = panels;
}

export function blockEditors() {
  return definitions.filter(view => view.blockTypes);
}

export function panelExtensions(blockType?: string) {
  return definitions.filter(view => blockType === undefined ? !view.blockTypes : view.blockTypes?.includes(blockType));
}

export function panelExtension(key: string) {
  return definitions.find(view => view.key === key);
}
