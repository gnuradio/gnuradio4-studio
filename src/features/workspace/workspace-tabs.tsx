import { useEffect, useRef } from 'react';
import type { InstrumentWorkspaces } from '../graph-document/model/studio-workspace';
import './instruments.css';

export function WorkspaceTabs({ workspaces, active, onChange }: {
  workspaces?: InstrumentWorkspaces;
  active?: string;
  onChange(id?: string): void;
}) {
  const selected = useRef<HTMLButtonElement>(null);
  const tabs = workspaces?.version ? workspaces.boards : [{ id: '', name: 'Default' }, ...workspaces?.boards ?? []];
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return <div role="tablist" aria-label="Instrument tabs" className="workspace-tabs">
    {tabs.map(({ id, name }, index) => {
      const current = id === (active ?? '');
      return <button key={id} role="tab" data-workspace={id} aria-selected={current} tabIndex={current ? 0 : -1}
        ref={current ? selected : undefined} title={name} onClick={() => { if (!current) onChange(id || undefined); }}
        onKeyDown={event => {
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
            event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length :
            event.key === 'ArrowRight' ? (index + 1) % tabs.length : undefined;
          if (next === undefined) return;
          event.preventDefault();
          const target = event.currentTarget.parentElement?.querySelectorAll('button')[next];
          target?.focus();
          target?.click();
        }}>{name}</button>;
    })}
  </div>;
}
