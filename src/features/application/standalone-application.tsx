import { useEffect, useRef, useState } from 'react';
import { WorkspaceTabs } from '../workspace/workspace-tabs';
import type { InstrumentWorkspaces } from '../graph-document/model/studio-workspace';
import { ApplicationView, type ApplicationViewProps } from './application-view';
import { Fullscreen } from './fullscreen';
import { OwnedDisplay } from './runtime/owned-display';
import { panelExtension } from '../workspace/model/panel-extensions';
import { resolveVisualization } from '../workspace/model/visualization-registry';

type Props = ApplicationViewProps & {
  title: string;
  workspaces?: InstrumentWorkspaces;
  sessionId?: string | null;
  owner?: string | null;
  execution?: string;
  busy: boolean;
  ready: boolean;
  disconnected?: boolean;
  completed?: boolean;
  preparationError?: string;
  error?: string | null;
  start(): void;
  stop(): void;
};

export function StandaloneApplication({ title, sessionId, owner, execution, ready, busy, disconnected, completed,
  preparationError, error, workspaces, start, stop, ...view }: Props) {
  const [active, setActive] = useState(workspaces?.active);
  const [fit, setFit] = useState(false);
  const [details, setDetails] = useState(false);
  const launched = useRef(false);
  const [started, setStarted] = useState(false);
  const board = workspaces?.boards.find(row => row.id === active);
  const running = view.executionState === 'running';
  const visible = board && new Set(board.placements.filter(p => !p.hidden).map(p => p.panelId));
  const panels = view.panelEntries.filter(({ panel }) => visible ? visible.has(panel.id) : panel.visible);
  const missing = panels.find(({ panel, nodeBlockTypeId }) => panel.kind !== 'control' &&
    (panel.bindings ? !panelExtension(panel.visualizationId) : !resolveVisualization(nodeBlockTypeId ?? '', panel)));
  const problem = preparationError || (!started && missing && missing.panel.kind !== 'control'
    ? 'Visualization unavailable · ' + missing.panel.visualizationId + '. Check installation and approval.' : undefined);
  useEffect(() => {
    if (sessionId) window.gr4StudioShell?.ownedSession?.(sessionId);
  }, [sessionId]);
  useEffect(() => {
    if (launched.current || !ready || busy || problem) return;
    launched.current = true;
    setStarted(true);
    start();
  }, [ready, busy, problem, start]);
  const status = disconnected ? 'Disconnected' : busy ? (running ? 'Stopping…' : 'Connecting…') :
    problem || error ? 'Attention' : running ? 'Running' : completed ? 'Finished' : started ? 'Stopped' : 'Preparing…';
  return <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
    <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-panel px-3 py-2">
      <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h1>
      <span role="status" className={running ? 'text-xs text-emerald-300' : 'text-xs'}>{status}</span>
      {board && board.mode !== 'docked' && <button className="inspector-button" onClick={() => setFit(!fit)}>{fit ? '100%' : 'Fit'}</button>}
      <button className="inspector-button" aria-expanded={details} onClick={() => setDetails(!details)}>Details</button>
      <Fullscreen display />
      {problem ? <button className="inspector-button" onClick={() => location.reload()}>Retry</button> :
        <button className="inspector-button min-w-20" disabled={busy || !ready || disconnected}
          onClick={running ? stop : start}>{running ? '■ Stop' : error ? 'Retry' : completed ? 'Run Again' : '▶ Start'}</button>}
    </header>
    {details && <div className="border-b border-border bg-panel px-3 py-2 text-xs">
      Managed local backend · {sessionId ?? 'No active session'} · Closing this window ends the application.
      <button className="ml-3 underline" onClick={() => void window.gr4StudioShell?.revealControlPlaneLog?.()}>Show backend log</button>
    </div>}
    {(problem || error || disconnected) && <p role="alert" className="bg-rose-950 px-4 py-3 text-sm text-rose-100">
      {problem || error || 'Connection lost. Waiting for the local session.'}</p>}
    {workspaces && <WorkspaceTabs workspaces={workspaces} active={active} onChange={setActive} />}
    <main className="min-h-0 flex-1 overflow-hidden">
      {running && !panels.length && <div className="grid h-full place-items-center text-sm text-slate-400">
        Running · No instruments on this workspace
      </div>}
      {running && panels.length > 0 && execution && !disconnected && owner && <OwnedDisplay key={execution} ownerKey={owner}>
        <ApplicationView {...view} board={board} fit={fit} />
      </OwnedDisplay>}
      {!running && !problem && !error && <div className="grid h-full place-items-center text-sm text-slate-400">
        {status === 'Stopped' ? 'Stopped. Press Start to run again.' : status}
      </div>}
    </main>
  </div>;
}
