import { useEffect, useRef, useState } from 'react';
import type { BlockDetails } from '../../lib/api/block-details';
import { getSession } from '../../lib/api/sessionsApi';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { buildCurrentGraphSubmissionFromEditorSnapshot } from '../runtime-submission/model/current-graph-submission';
import { scopedSettings } from '../runtime-session/model/scoped-settings';
import { executionKey } from '../runtime-session/model/stream-identity';
import { editorExecution } from './hooks/use-runtime-block-settings';
import { differences, editDefaults, type Difference } from './defaults';

type Props = {
  sessionId: string;
  execution: string;
  catalog: ReadonlyMap<string, BlockDetails>;
  block?: string;
  close(): void;
  applied(rows: Difference[]): void;
};

export function ReviewDefaults({ sessionId, execution, catalog, block, close, applied }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, show] = useState<Difference[]>([]);
  const [selected, select] = useState<Difference[]>([]);
  const [error, report] = useState('');
  const [busy, setBusy] = useState(true);
  const [generation, refresh] = useState(0);
  const commit = useRef<(chosen: Difference[]) => void>();
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const snapshot = useEditorStore.getState().getGraphSnapshot();
    const blocks = snapshot.nodes.flatMap(node => {
      const nodeId = node.instanceId;
      const details = catalog.get(node.blockTypeId);
      const current = () => editorExecution(sessionId, nodeId, node.blockTypeId) === execution;
      if (!details || (block && block !== nodeId) || !current()) return [];
      const access = scopedSettings({ sessionId, execution, nodeId, parameters: details.parameters, signal, current });
      const release = access.observe(() => {});
      signal.addEventListener('abort', release, { once: true });
      const inspect = async () => {
        const values = await access.read().catch(() => ({}));
        return differences(node, details.parameters, values, name => {
          const state = access.snapshot(name);
          return state.stale || state.pending || state.unconfirmed || !!state.error;
        });
      };
      return [{ node, access, inspect }];
    });
    const read = async (selection?: Difference[]) => {
      const result: Difference[] = [];
      for (const entry of blocks) {
        signal.throwIfAborted();
        if (!selection || selection.some(row => row.node === entry.node)) result.push(...await entry.inspect());
      }
      return result;
    };
    select([]);
    show([]);
    report('');
    setBusy(true);
    void read().then(result => {
      if (signal.aborted) return;
      show(result);
      setBusy(false);
    }).catch(() => { if (!signal.aborted) { report('Readback failed. Refresh to retry.'); setBusy(false); } });
    commit.current = chosen => {
      setBusy(true);
      report('');
      void (async () => {
        const revisions = blocks.map(({ access }) => access.revision());
        const fresh = await read(chosen);
        const session = await getSession(sessionId, signal);
        signal.throwIfAborted();
        const editor = useEditorStore.getState();
        if (session.state !== 'running' || executionKey(session) !== execution || editor.nodes !== snapshot.nodes ||
            !chosen.every(row => {
              const index = blocks.findIndex(entry => entry.node === row.node);
              const source = blocks[index]?.access;
              const state = source?.snapshot(row.field.name);
              return source?.current() && revisions[index] === source.revision() && state && !state.stale && !state.pending && !state.unconfirmed && !state.error &&
                fresh.some(next => next.node === row.node && next.field === row.field && next.after &&
                  JSON.stringify(next.after) === JSON.stringify(row.after));
            })) throw Error('Stale selection. Refresh and review the current settings.');
        const nodes = editDefaults(editor.nodes, chosen);
        buildCurrentGraphSubmissionFromEditorSnapshot({ ...editor.getGraphSnapshot(), nodes }, { blockDetailsByType: catalog });
        useEditorStore.setState({ nodes });
        applied(chosen);
        close();
      })().catch(reason => {
        if (!signal.aborted) { report(String(reason)); setBusy(false); }
      });
    };
    return () => controller.abort();
  }, [sessionId, execution, catalog, block, generation, applied, close]);

  return <dialog ref={dialog} onCancel={close} aria-label="Review defaults"
    className="w-[42rem] max-w-[96vw] rounded-lg border border-border bg-panel p-4 text-sm text-slate-200 shadow-xl">
    <h2 className="text-lg font-semibold">Review defaults</h2>
    <p className="my-2 text-slate-300">Readbacks are taken separately for each block. Apply changes to the document, then use Save to write the file. Live settings stay unchanged.</p>
    <div className="grid grid-cols-3 gap-2 pl-5 text-xs font-semibold text-slate-400">
      <span>Setting</span><span>Authored</span><span>Effective</span>
    </div>
    <div className="max-h-[55vh] overflow-y-auto">
      {!rows.length && !busy && <p>No changed, eligible settings found.</p>}
      {[...new Set(rows.map(row => row.node))].map(node => {
        const group = rows.filter(row => row.node === node);
        const eligible = group.filter(row => row.after);
        const all = eligible.every(row => selected.includes(row));
        return <fieldset key={node.instanceId} disabled={busy} className="mb-3 border-t border-border">
          <legend className="py-1 font-semibold">{node.instanceId}
            {!!eligible.length && <button className="ml-3 text-xs text-cyan-300" onClick={() =>
              select([...selected.filter(row => row.node !== node), ...(all ? [] : eligible)])}>
              {all ? 'Clear block' : 'Select block'}</button>}</legend>
          {group.map(row => <label key={row.field.name}
            className="grid grid-cols-[auto_1fr_1fr_1fr] items-center gap-2 break-words py-1 hover:bg-slate-800">
            <input type="checkbox" aria-label={node.instanceId + '.' + row.field.name} disabled={!row.after}
              checked={selected.includes(row)} onChange={e => select(e.target.checked ? [...selected, row] : selected.filter(r => r !== row))} />
            <span>{row.field.name}<small className="block text-slate-400">{row.field.declaredType ?? row.field.valueType} {row.field.unit}</small></span>
            <span>{row.before.value}</span>
            <span className={row.after ? 'text-emerald-300' : 'text-amber-200'}>{row.after ? '→ ' + row.after.value : row.reason}</span>
          </label>)}
        </fieldset>;
      })}
    </div>
    {error && <p role="alert" className="my-2 text-amber-200">{error}</p>}
    <footer className="mt-3 flex flex-wrap justify-end gap-3">
      <button onClick={close}>Cancel</button>
      <button disabled={busy} onClick={() => refresh(n => n + 1)}>Refresh</button>
      <button className="rounded bg-emerald-800 px-3 py-1 disabled:opacity-50" disabled={busy || !selected.length}
        onClick={() => commit.current?.(selected)}>{busy ? 'Checking…' : 'Apply selected (' + selected.length + ')'}</button>
    </footer>
  </dialog>;
}
