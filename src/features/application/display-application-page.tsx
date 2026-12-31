import { Fullscreen } from './fullscreen';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { StatusPill } from '../../components/status-pill';
import { getSession } from '../../lib/api/sessionsApi';
import { DetachedSettings } from '../inspector/hooks/use-runtime-block-settings';
import { DisplaySession } from '../control-panels/display-session';
import { useRuntimePlotSettings } from './plotting/use-runtime-plot-settings';
import { sessionKey, executionKey } from '../runtime-session/model/stream-identity';
import { variableReadback } from './runtime/variable-readback';
import type { BindingVariable } from './runtime/named-bindings';
import { displayWriteExecution, rebindDisplay } from './runtime/rebind-display';
import { OwnedDisplay } from './runtime/owned-display';
import { WorkspaceTabs } from '../workspace/workspace-tabs';
import { ApplicationView } from './application-view';
import {
  publishDisplayApplicationVariableUpdate,
  readDisplayApplicationLaunchSnapshot,
  retainDisplayLaunch,
  type DisplayApplicationLaunchSnapshot,
} from './runtime/display-application-launch';
import type { ExpressionBinding } from '../variables/model/types';

function DisplayApplicationRuntime({ snapshot }: { snapshot: DisplayApplicationLaunchSnapshot }) {
  // Each display owns its view selection and runtime moves, independently of the document.
  const [fit, setFit] = useState(false);
  const [active, setActive] = useState(snapshot.workspaces?.active);
  const [boards, setBoards] = useState(() => snapshot.workspaces?.boards ?? (snapshot.board ? [snapshot.board] : []));
  const board = snapshot.workspaces ? boards.find(row => row.id === active) : boards[0];
  const sessionQuery = useQuery({
    queryKey: ['display-application-session', snapshot.launchId],
    queryFn: ({ signal }) => getSession(snapshot.sessionId, AbortSignal.any([signal, AbortSignal.timeout(5000)])),
    refetchInterval: 1000, refetchIntervalInBackground: true,
    retry: false, gcTime: 0, networkMode: 'always',
  });
  const observed = sessionQuery.data;
  const session = sessionQuery.isSuccess && sessionQuery.isFetchedAfterMount && observed &&
    sessionKey(observed) === snapshot.sessionKey ? observed : undefined;
  const execution = session?.state === 'running' ? executionKey(session) : undefined;
  const writeExecution = displayWriteExecution(session, snapshot.launchExecution);
  const [readback, setReadback] = useState<{ execution: string; variables: readonly BindingVariable[] }>();
  useEffect(() => {
    if (!execution) return;
    const link = variableReadback({ tabId: snapshot.sourceTabId, execution },
      variables => setReadback({ execution, variables }));
    return () => link?.close();
  }, [execution, snapshot.sourceTabId]);
  const entries = useMemo(() => {
    if (!session) return [];
    const panels = rebindDisplay(snapshot.panelEntries, session, snapshot.launchExecution);
    if (!execution || execution !== readback?.execution) return panels;
    return panels.map(entry => entry.graph ? { ...entry, graph: { ...entry.graph, variables: readback.variables } } : entry);
  }, [execution, session, snapshot, readback]);
  const panelEntries = useRuntimePlotSettings(entries, session, true);
  const title = snapshot.title.trim() || 'Application';
  const [returnError, setReturnError] = useState('');
  const statusText = sessionQuery.isPending ? 'Checking session…' : !session
    ? sessionQuery.isError ? 'Disconnected · Reconnecting…' : 'Session replaced · Reopen from Studio'
    : session.lastError ?? session.completionReason ?? (session.state === 'stopped' ? 'Start from Studio' : '');
  async function returnToEditor() {
    if (window.gr4StudioShell?.presentation) {
      if (!await window.gr4StudioShell.presentation('return')) setReturnError('Reopen the Studio editor to manage execution.');
    } else window.close();
  }
  const updateVariableValue = (variableName: string, binding: ExpressionBinding) => {
    if (!writeExecution) return;
    publishDisplayApplicationVariableUpdate({
      launchId: snapshot.launchId, execution: writeExecution,
      sourceTabId: snapshot.sourceTabId,
      variableName,
      binding,
    });
  };

  useEffect(() => {
    window.document.title = `${title} - gr4-studio`;
  }, [title]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-slate-950 px-3 py-1">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-sm font-semibold text-slate-100">{title}</h1>
          <p title={statusText} className="truncate text-xs text-slate-300">{statusText}</p>
          {execution && !writeExecution && <span className="shrink-0 text-xs text-slate-300">Read-only display</span>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
        {board && board.mode !== 'docked' && <button onClick={() => setFit(!fit)}>{fit ? '100%' : 'Fit'}</button>}
        <Fullscreen display />
        <button title="Close this display and manage Start or Stop in Studio. Execution continues."
          onClick={() => void returnToEditor()}>Return to Studio</button>
        <details className="relative shrink-0" onBlur={event => { event.currentTarget.open = false; }}
          onKeyDown={event => { if (event.key === 'Escape') event.currentTarget.open = false; }}>
          <summary className="cursor-pointer list-none" title={`Session ${snapshot.sessionId}`}>
            {session ? <StatusPill status={session.state} /> : 'Session'}
          </summary>
          <div className="absolute right-0 z-40 mt-1 w-max max-w-[80vw] break-all rounded border border-border bg-panel p-3 text-sm shadow-lg">
            Session {snapshot.sessionId}<br />
            {session?.executionId && <>Execution {session.executionId}<br /></>}
            Start and stop in Studio. Closing this window leaves the session unchanged.
          </div>
        </details>
        </div>
      </header>
      {returnError && <p role="alert">{returnError}</p>}
      {!session && <div role="status" className="p-4 text-sm">{statusText}
        <button className="ml-3 underline" disabled={sessionQuery.isFetching} onClick={() => void sessionQuery.refetch()}>Retry</button>
      </div>}
      {(snapshot.workspaces || !snapshot.board) &&
        <WorkspaceTabs workspaces={snapshot.workspaces} active={active} onChange={setActive} />}
      <main className="min-h-0 flex-1 overflow-hidden">
        {session && (
          <DetachedSettings.Provider value={{ execution: writeExecution, submitted: snapshot.submitted ?? {} }}>
            <DisplaySession.Provider value={{
              sourceTabId: snapshot.sourceTabId, runningId: session.id,
              executionId: writeExecution ? session.executionId : undefined,
            }}>
              <ApplicationView fit={fit} key={execution ?? session.state} panelEntries={panelEntries} layout={snapshot.layout} board={board}
                move={p => setBoards(rows => rows.map(row => row.id === board?.id
                  ? { ...row, placements: [...row.placements.filter(item => item.panelId !== p.panelId), p] } : row))}
                executionState={session.state} onUpdateVariableValue={writeExecution ? updateVariableValue : undefined} />
            </DisplaySession.Provider>
          </DetachedSettings.Provider>
        )}
      </main>
    </div>
  );
}

export function DisplayApplicationPage() {
  const { launchId } = useParams();
  const [snapshot, setSnapshot] = useState<DisplayApplicationLaunchSnapshot | null>(() =>
    launchId && typeof window !== 'undefined'
      ? readDisplayApplicationLaunchSnapshot(launchId, window.sessionStorage) ?? readDisplayApplicationLaunchSnapshot(launchId)
      : null,
  );
  const [snapshotLoaded, setSnapshotLoaded] = useState(Boolean(snapshot));
  const title = useMemo(() => snapshot?.title.trim() || 'Application', [snapshot?.title]);

  useEffect(() => {
    window.document.title = `${title} - gr4-studio`;
  }, [title]);

  useEffect(() => {
    if (snapshot) retainDisplayLaunch(snapshot);
    if (!launchId || snapshot) {
      setSnapshotLoaded(true);
      return;
    }

    let cancelled = false;
    void window.gr4StudioShell?.getDisplayApplicationLaunchSnapshot?.(launchId).then((ipcSnapshot) => {
      if (cancelled) {
        return;
      }
      if (ipcSnapshot) {
        setSnapshot(ipcSnapshot as DisplayApplicationLaunchSnapshot);
      }
      setSnapshotLoaded(true);
    });

    if (!window.gr4StudioShell?.getDisplayApplicationLaunchSnapshot) {
      setSnapshotLoaded(true);
    }

    return () => {
      cancelled = true;
    };
  }, [launchId, snapshot]);

  if (!snapshotLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
        <div className="max-w-md rounded border border-slate-800 bg-slate-900 p-5">
          <h1 className="text-lg font-semibold">Opening application</h1>
          <p className="mt-2 text-base text-slate-400">Loading display launch snapshot.</p>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
        <div className="max-w-md rounded border border-slate-800 bg-slate-900 p-5">
          <h1 className="text-lg font-semibold">Application launch expired</h1>
          <p className="mt-2 text-base text-slate-400">
            The display application could not find its launch snapshot. Open the display again from Studio.
          </p>
        </div>
      </div>
    );
  }

  if (!snapshot.sessionKey) return <p>Reopen this display from Studio to verify its session.</p>;
  return (
    <OwnedDisplay key={snapshot.sessionKey} ownerKey={snapshot.sessionKey}>
      <DisplayApplicationRuntime snapshot={snapshot} />
    </OwnedDisplay>
  );
}
