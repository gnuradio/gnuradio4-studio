import type { ComponentProps } from 'react';
import { PanelHost } from './panel-host';
import { planPanel } from './panel-plan';
import type { WorkspacePanelViewModel } from '../workspace/workspace-view';

// Plan once across all containers so even an ordered audio stream has one owner.
export function planInstruments(entries: readonly WorkspacePanelViewModel[],
  runtime: Pick<ComponentProps<typeof PanelHost>, 'executionState' | 'onUpdateVariableValue' | 'onSaveConfig'>) {
  const owners = new Set<string>();
  return new Map(entries.map(entry => [entry.panel.id, {
    title: entry.panel.title || entry.panel.nodeId || entry.panel.id,
    content: <PanelHost entry={entry} plan={planPanel(entry, owners)} {...runtime} />,
  }]));
}
