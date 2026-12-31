import { instrumentSize } from '../workspace/model/instrument-sizing';
import { Coordination, LinkContext } from './coordination';
import { useState, type ComponentProps } from 'react';
import { PanelHost } from './panel-host';
import { planPanel } from './panel-plan';
import { instrumentLabel } from '../workspace/model/panel-titles';
import type { WorkspacePanelViewModel } from '../workspace/workspace-view';

// Plan once across all containers so even an ordered audio stream has one owner.
export function useInstrumentPlan(entries: readonly WorkspacePanelViewModel[],
  runtime: Pick<ComponentProps<typeof PanelHost>, 'executionState' | 'onUpdateVariableValue' | 'onSaveConfig' | 'editControls'>) {
  const [links] = useState(() => new Coordination());
  const owners = new Set<string>();
  return new Map(entries.map(entry => [entry.panel.id, {
    size: instrumentSize(entry.panel),
    title: instrumentLabel(entry.panel, entry.nodeBlockTypeId),
    content: <LinkContext.Provider value={{ links, group: entry.panel.kind === 'control' ? undefined : entry.panel.linkGroup }}>
      <PanelHost entry={entry} plan={planPanel(entry, owners)} {...runtime} />
    </LinkContext.Provider>,
  }]));
}
