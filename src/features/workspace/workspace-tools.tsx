import { useRef, useState, type ReactNode } from 'react';
import type { WorkspaceMode } from '../graph-document/model/studio-workspace';

export function ActionDialog({ title, close, children }: {
  title: string; close(): void; children: ReactNode;
}) {
  return <dialog aria-label={title} className="instrument-dialog action-dialog" onCancel={close}
    ref={el => { if (el && !el.open) { el.showModal(); el.querySelector('input')?.select(); } }}>
    <h3>{title}</h3>
    {children}
  </dialog>;
}

export function Confirmation({ title, children, action, close, accept, destructive = false }: {
  title: string; children: ReactNode; action: string; close(): void; accept(): void; destructive?: boolean;
}) {
  return <ActionDialog title={title} close={close}>
    <p>{children}</p>
    <footer><button onClick={close}>Cancel</button>
      <button className={destructive ? 'instrument-danger' : 'instrument-primary'} onClick={accept}>{action}</button>
    </footer>
  </ActionDialog>;
}

function Menu({ name, children }: { name: string; children: ReactNode }) {
  const root = useRef<HTMLDetailsElement>(null);
  return <details className="instrument-menu" ref={root} onKeyDown={event => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && root.current &&
        !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
      root.current.open = true;
      const items = Array.from(root.current.querySelectorAll<HTMLButtonElement>('button:enabled'));
      const index = items.findIndex(item => item === event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        event.key === 'ArrowDown' ? (index + 1) % items.length : index <= 0 ? items.length - 1 : index - 1;
      items[next]?.focus();
    }
    if (event.key === 'Escape' && root.current) {
      root.current.open = false;
      root.current.querySelector('summary')?.focus();
    }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary>{name} ▾</summary>
    <div onClick={event => {
      if (root.current && (event.target as Element).closest('button')) root.current.open = false;
    }}>{children}</div>
  </details>;
}

export function TabTools({ name, create, rename, remove }: {
  name: string; create(name: string, mode: WorkspaceMode): void; rename(name: string): void; remove?(): void;
}) {
  const [dialog, show] = useState<'new' | 'rename' | 'remove'>();
  const close = () => show(undefined);
  return <>
    <button className="instrument-show" title="Create instrument tab" onClick={() => show('new')}>+ Tab</button>
    <Menu name="Tab">
      <button onClick={() => show('rename')}>Rename tab…</button>
      {remove && <button onClick={() => show('remove')}>Remove tab…</button>}
    </Menu>
    {dialog === 'remove' && remove && <Confirmation title="Remove tab?" action="Remove tab" destructive
      accept={() => { remove(); close(); }} close={close}>
      Remove “{name}” and its layouts? Its instruments and connections stay in the document.
    </Confirmation>}
    {(dialog === 'new' || dialog === 'rename') && <ActionDialog
      title={dialog === 'new' ? 'New instrument tab' : 'Rename tab'} close={close}>
      <form onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const title = String(data.get('name')).trim();
        if (dialog === 'new') create(title, data.get('mode') === 'floating' ? 'floating' : 'docked');
        else if (title && title !== name) rename(title);
        close();
      }}>
        <label>Tab name<input name="name" aria-label="Tab name" maxLength={80}
          defaultValue={dialog === 'new' ? '' : name} placeholder="Automatic" /></label>
        {dialog === 'new' && <label>Layout<select name="mode" aria-label="Layout">
          <option value="docked">Docked</option><option value="floating">Floating</option>
        </select></label>}
        <footer><button type="button" onClick={close}>Cancel</button>
          <button className="instrument-primary" type="submit">{dialog === 'new' ? 'Create tab' : 'Rename'}</button>
        </footer>
      </form>
    </ActionDialog>}
  </>;
}

export function LayoutMenu({ children }: { children: ReactNode }) {
  return <Menu name="Layout">{children}</Menu>;
}
