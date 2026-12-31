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
import { ApplicationView } from './application-view';
import {
  publishDisplayApplicationVariableUpdate,
  readDisplayApplicationLaunchSnapshot,
  retainDisplayLaunch,
  type DisplayApplicationLaunchSnapshot,
} from './runtime/display-application-launch';
import type { ExpressionBinding } from '../variables/model/types';

function DisplayApplicationRuntime({ snapshot }: { snapshot: DisplayApplicationLaunchSnapshot }) {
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
  const statusText = sessionQuery.isPending ? 'Checking session…' : !session
    ? 'Session unavailable or replaced'
    : session.lastError ?? session.completionReason ?? `Session ${snapshot.sessionId}`;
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
      <header className="flex min-h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-950 px-4 py-2">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-slate-100">{title}</h1>
          <p className="truncate text-xs text-slate-500">{statusText}{execution && !writeExecution && ' · Read-only display'}</p>
        </div>
        <StatusPill status={session?.state ?? 'error'} />
      </header>
      <main className="min-h-0 flex-1 overflow-hidden">
        {session && (
          <DetachedSettings.Provider value={{ execution: writeExecution, submitted: snapshot.submitted ?? {} }}>
            <DisplaySession.Provider value={{
              sourceTabId: snapshot.sourceTabId, runningId: session.id,
              executionId: writeExecution ? session.executionId : undefined,
            }}>
              <ApplicationView key={execution ?? session.state} panelEntries={panelEntries} layout={snapshot.layout} board={snapshot.board}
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
            The display application could not find its launch snapshot. Run the graph again from Studio.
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
