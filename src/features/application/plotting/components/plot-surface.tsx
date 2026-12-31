import { FrequencyView, useFrequencyView } from '../frequency-view';
import { createPortal } from 'react-dom';
import { InstrumentTools } from '../../../../components/instrument-pane';
import { useContext, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { PlotAdapterSwitch } from '../adapters/plot-adapter-switch';
import type { PlotAxisMode, PlotDataFrame, PlotRuntimeBinding, PlotViewSpec } from '../model/types';
import { derivePlotVisibleState, hasRenderableImage, hasRenderableSeries } from './plot-visible-state';

type PlotSurfaceProps = {
  spec: PlotViewSpec;
  frame: PlotDataFrame;
  binding?: PlotRuntimeBinding;
  isPaused?: boolean;
  onPausedChange?: (paused: boolean) => void;
  axisMode?: PlotAxisMode;
  onAxisModeChange?: (mode: PlotAxisMode) => void;
  viewResetKey?: number;
  onViewReset?: () => void;
};

type ContextMenuState = {
  x: number;
  y: number;
} | null;

function shortenEndpoint(endpoint: string | undefined): string {
  const trimmed = endpoint?.trim() ?? '';
  if (trimmed.length <= 48) {
    return trimmed;
  }
  return `${trimmed.slice(0, 45)}...`;
}

function useVisibleRefreshFps(params: {
  sequence?: number;
  state?: NonNullable<PlotDataFrame['meta']>['state'];
}): number | null {
  const lastRef = useRef<{ sequence: number | null; seenAtMs: number | null; fpsHz: number | null }>({
    sequence: null,
    seenAtMs: null,
    fpsHz: null,
  });
  const lastBadgeUpdate = useRef(0);
  const [fpsHz, setFpsHz] = useState<number | null>(null);

  useEffect(() => {
    if (params.state !== 'ready' || typeof params.sequence !== 'number' || !Number.isFinite(params.sequence)) {
      lastRef.current = {
        sequence: null,
        seenAtMs: null,
        fpsHz: null,
      };
      setFpsHz(null);
      return;
    }

    const nowMs = performance.now();
    const previous = lastRef.current;
    if (previous.sequence === params.sequence) {
      return;
    }

    let nextFpsHz: number | null = previous.fpsHz;
    if (previous.seenAtMs !== null) {
      const elapsedMs = nowMs - previous.seenAtMs;
      if (elapsedMs > 0) {
        const instantFpsHz = 1000 / elapsedMs;
        nextFpsHz = nextFpsHz === null ? instantFpsHz : nextFpsHz * 0.75 + instantFpsHz * 0.25;
      }
    }

    lastRef.current = {
      sequence: params.sequence,
      seenAtMs: nowMs,
      fpsHz: nextFpsHz,
    };
    if (nextFpsHz !== null && nowMs - lastBadgeUpdate.current >= 500) {
      lastBadgeUpdate.current = nowMs;
      setFpsHz(nextFpsHz);
    }
  }, [params.sequence, params.state]);

  return fpsHz;
}

function formatRateBadge(params: { renderFps: number | null; ingressFps: number | null }): string | null {
  const parts: string[] = [];
  if (typeof params.renderFps === 'number' && Number.isFinite(params.renderFps) && params.renderFps > 0) {
    parts.push(`view ≈ ${params.renderFps.toFixed(1)}/s`);
  }
  if (typeof params.ingressFps === 'number' && Number.isFinite(params.ingressFps) && params.ingressFps > 0) {
    parts.push(`delivery ≈ ${params.ingressFps.toFixed(1)}/s`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function PlotSurface({
  spec,
  frame,
  binding,
  isPaused = false,
  onPausedChange,
  axisMode = 'x',
  onAxisModeChange,
  viewResetKey = 0,
  onViewReset,
}: PlotSurfaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const aging = frame.meta?.receivedAt !== undefined;
  const [, refreshAge] = useState(0);
  useEffect(() => {
    if (!aging) return;
    const timer = window.setInterval(() => refreshAge(v => v + 1), 1000);
    return () => clearInterval(timer);
  }, [aging]);
  const [diagnosticsCollapsed, setDiagnosticsCollapsed] = useState(true);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const viewport = host.ownerDocument.defaultView ?? window;
    let pending = 0;
    const observer = new viewport.ResizeObserver((entries) => {
      const next = entries[0];
      if (!next) {
        return;
      }
      const width = Math.floor(next.contentRect.width);
      const height = Math.floor(next.contentRect.height);
      // Resizing the chart synchronously can trigger another observation during delivery.
      viewport.cancelAnimationFrame(pending);
      pending = viewport.requestAnimationFrame(() => {
        setSize(prev => prev.width === width && prev.height === height ? prev : { width, height });
      });
    });
    observer.observe(host);

    return () => {
      viewport.cancelAnimationFrame(pending);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!contextMenu) {
      return undefined;
    }

    const viewport = hostRef.current?.ownerDocument.defaultView ?? window;
    const closeMenu = () => setContextMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    viewport.addEventListener('pointerdown', closeMenu);
    viewport.addEventListener('scroll', closeMenu, true);
    viewport.addEventListener('keydown', handleKeyDown);
    return () => {
      viewport.removeEventListener('pointerdown', closeMenu);
      viewport.removeEventListener('scroll', closeMenu, true);
      viewport.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  const visibleState = derivePlotVisibleState({
    frame,
    width: size.width,
    height: size.height,
  });
  const showAdapter =
    visibleState === 'live' || (visibleState === 'loading' && (hasRenderableSeries(frame) || hasRenderableImage(frame)));
  const age = frame.meta?.receivedAt === undefined ? undefined : Math.max(0, (Date.now() - frame.meta.receivedAt) / 1000);
  const stale = age !== undefined && (frame.meta?.state !== 'ready' ||
    (binding?.transport !== 'http_snapshot' && age > Math.max(3, (binding?.updateMs ?? 500) * .005)));
  const statusLabel = isPaused ? 'Paused' : stale ? 'Stale' : visibleState;
  const transportLabel = binding?.transport?.trim() || 'n/a';
  const endpointLabel = binding?.showEndpointInUi === false ? '' : shortenEndpoint(binding?.endpoint);
  const rateLabel = formatRateBadge({
    renderFps: useVisibleRefreshFps({
      sequence: frame.meta?.sequence,
      state: frame.meta?.state,
    }),
    ingressFps: frame.meta?.liveIngressFpsHz ?? null,
  });
  const statusText =
    frame.meta?.errorMessage ?? frame.meta?.statusMessage ?? (visibleState === 'loading' ? 'Connecting live source...' : null);
  const frequency = useFrequencyView(spec, frame, binding);
  const navigation = (spec.kind !== 'waterfall' || !!frequency.grid) && showAdapter;
  const fixedAspect = spec.equalAspect && frame.meta?.xyRenderMode === 'scatter';
  const message = visibleState === 'too-small' ? 'Enlarge panel to plot' :
    statusText || (visibleState === 'loading' ? 'Connecting…' : 'Waiting for measurements…');

  const openContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onPausedChange && !onViewReset && !onAxisModeChange) {
      return;
    }
    event.preventDefault();
    const hostBounds = hostRef.current?.getBoundingClientRect();
    const menuWidth = 176;
    const menuHeight = 168;
    const maxX = Math.max(0, (hostBounds?.width ?? size.width) - menuWidth - 4);
    const maxY = Math.max(0, (hostBounds?.height ?? size.height) - menuHeight - 4);
    const localX = hostBounds ? event.clientX - hostBounds.left : event.clientX;
    const localY = hostBounds ? event.clientY - hostBounds.top : event.clientY;
    setContextMenu({
      x: Math.min(Math.max(4, localX), maxX),
      y: Math.min(Math.max(4, localY), maxY),
    });
  };

  const togglePaused = () => {
    onPausedChange?.(!isPaused);
    setContextMenu(null);
  };

  const selectAxisMode = (mode: PlotAxisMode) => {
    onAxisModeChange?.(mode);
    setContextMenu(null);
  };

  const resetView = () => {
    frequency.zoom();
    onViewReset?.();
    setContextMenu(null);
  };

  const tools = useContext(InstrumentTools);
  const toolbar = (
    <div className="plot-toolbar flex h-6 shrink-0 items-center gap-1 px-1 text-xs">
      {!tools && <span className="min-w-0 flex-1 truncate font-semibold" title={spec.title}>{spec.title}</span>}
      {frequency.group && <span className="truncate font-medium tabular-nums"
        data-frequency-group={frequency.group} data-peers={frequency.peers}
        data-min={frequency.view?.min} data-max={frequency.view?.max} data-hz={frequency.cursor}
        title="Use the same group, Hz reference, bin count and frequency edges. Only X is shared. Wheel to zoom, Shift-drag to pan, double-click to reset.">
        {frequency.peers ? '↔' : '◇'} {frequency.group} · {frequency.cursor !== undefined
          ? frequency.cursor.toFixed(2) + ' Hz' : frequency.peers ? 'Linked Hz' : frequency.grid ? 'No matching Hz peer' : 'No ready Hz grid'}
      </span>}
      <span role="status">{isPaused ? 'Paused' : stale ? 'Stale' : ''}</span>
      <button type="button" className="px-1 hover:underline" aria-expanded={!diagnosticsCollapsed}
        aria-label={diagnosticsCollapsed ? 'Expand diagnostics' : 'Collapse diagnostics'}
        onClick={() => setDiagnosticsCollapsed(value => !value)}>Info</button>
      <button type="button" className="px-1 font-bold" aria-label="Plot actions" title="Plot actions"
        aria-expanded={!!contextMenu} onPointerDown={e => e.stopPropagation()}
        onClick={() => setContextMenu(contextMenu ? null : { x: Math.max(0, size.width - 194), y: tools ? 0 : 24 })}>•••</button>
    </div>
  );
  return (
    <div className="relative flex h-full w-full min-h-0 min-w-0 flex-col" onContextMenu={openContextMenu}
      onKeyDown={event => {
        if (event.key === 'Escape') setDiagnosticsCollapsed(true);
        if (navigation && event.key === 'Home') { event.preventDefault(); resetView(); }
      }}>
      {tools ? createPortal(toolbar, tools) : toolbar}
      <div ref={hostRef} className="relative min-h-0 flex-1">
      {showAdapter ? (
        <FrequencyView.Provider value={frequency}><PlotAdapterSwitch
          spec={spec}
          frame={frame}
          width={size.width}
          height={size.height}
          axisMode={axisMode}
          viewResetKey={viewResetKey}
        /></FrequencyView.Provider>
      ) : null}
      {!showAdapter && <div role="status" className="absolute inset-0 grid place-items-center overflow-auto break-words p-2 text-center text-sm">
        {message}
      </div>}
      </div>
      {contextMenu ? (
        <div
          className="absolute z-40 max-h-[85%] overflow-auto w-48 rounded border border-slate-700 bg-slate-950 py-1 text-xs text-slate-100 shadow-xl shadow-slate-950/50"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onContextMenu={(event) => event.preventDefault()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {onPausedChange ? (
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-1.5 text-left transition hover:bg-slate-800 focus:bg-slate-800 focus:outline-none"
              role="menuitem"
              onClick={togglePaused}
            >
              <span>{isPaused ? 'Resume updates' : 'Pause updates'}</span>
            </button>
          ) : null}
          {navigation && onViewReset ? (
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-1.5 text-left transition hover:bg-slate-800 focus:bg-slate-800 focus:outline-none"
              role="menuitem"
              onClick={resetView}
            >
              <span>Reset view</span>
              <span className="text-xs text-slate-500">Home</span>
            </button>
          ) : null}
          {navigation && spec.kind !== 'waterfall' && !fixedAspect && onAxisModeChange ? (
            <div className="my-1 border-t border-slate-800 pt-1" role="group" aria-label="Navigation axes">
              {(['x', 'y', 'xy'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left transition hover:bg-slate-800 focus:bg-slate-800 focus:outline-none"
                  role="menuitemradio"
                  aria-checked={axisMode === mode}
                  onClick={() => selectAxisMode(mode)}
                >
                  <span>{mode === 'x' ? 'X axis' : mode === 'y' ? 'Y axis' : 'X/Y axes'}</span>
                  <span className="text-xs text-slate-500">{axisMode === mode ? 'selected' : ''}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {!diagnosticsCollapsed && (
        <div className="absolute top-7 right-1 z-30 max-h-[80%] max-w-full overflow-auto rounded border border-slate-700 bg-slate-950 p-2 text-xs">
          <p>{statusLabel} · {transportLabel}</p>
          {rateLabel && <p>{rateLabel}</p>}
          {age !== undefined && <p>Last valid receipt {age.toFixed(1)} s ago</p>}
          {frame.meta?.received !== undefined && <p>Received {frame.meta.received} · local replacements {frame.meta.replacements}</p>}
          {frame.image?.history && <p>Native evictions {frame.image.history.lost} · reconnects {frame.image.history.reconnects}
            {' · '}configuration resets {frame.image.history.configResets}</p>}
          {frame.meta?.sequenceDelta !== undefined && <p>Producer sequence Δ {frame.meta.sequenceDelta} (includes publication pacing)</p>}
          {spec.phosphor && <p>Persistence · {spec.phosphor.colorMap} · {spec.phosphor.decayMs} ms</p>}
          {endpointLabel && <p title={binding?.endpoint}>{endpointLabel}</p>}
          {statusText && <p>{statusText}</p>}
        </div>
      )}
    </div>
  );
}
