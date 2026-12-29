import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { getBlockSettings, type RuntimeSettingsObject } from '../../../lib/api/block-settings';
import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { WorkspacePanelViewModel } from '../../workspace/workspace-view';

// Only presentation values belong in a plot overlay. Never replace the graph's
// bindings, connection settings or port counts with a runtime response.
const displayKeys = [
  'autoscale', 'persistence', 'phosphor_intensity', 'phosphor_decay_ms',
  'x_min', 'x_max', 'y_min', 'y_max', 'z_min', 'z_max',
] as const;

export function plotDisplayValues(settings: RuntimeSettingsObject) {
  const values: Record<string, string> = {};
  for (const key of displayKeys) {
    const value = settings[key];
    if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
      values[key] = String(value);
    }
  }
  return values;
}

export function plotTarget(entry: WorkspacePanelViewModel, session?: SessionRecord | null) {
  if (!entry.submittedPlot || !session?.executionId || session.state !== 'running' || entry.bindingSessionId !== session.id) {
    return undefined;
  }
  return entry.panel.nodeId;
}

export function useRuntimePlotSettings(
  entries: WorkspacePanelViewModel[],
  session: SessionRecord | null | undefined,
  poll: boolean,
) {
  const ids = [...new Set(entries.flatMap(entry => plotTarget(entry, session) ?? []))];
  const values = useQueries({
    queries: session ? ids.map(nodeId => ({
      // The common prefix lets accepted inspector, widget and expression
      // writes invalidate the plot. Detached windows also need fresh reads.
      queryKey: ['runtime-block-settings', session.id, nodeId, session.executionId, 'plot'],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const settings = await getBlockSettings(session.id, nodeId);
        signal.throwIfAborted();
        return plotDisplayValues(settings);
      },
      gcTime: 0,
      retry: false,
      refetchInterval: poll ? 1000 : false as const,
    })) : [],
    combine: results => {
      const confirmed = new Map<string, Record<string, string>>();
      results.forEach((result, i) => {
        // A failed refetch retains the last confirmed data for this execution in Query.
        // An initial failed read has no data and may still report isFetchedAfterMount.
        if (result.data !== undefined && result.isFetchedAfterMount) confirmed.set(ids[i], result.data);
      });
      return confirmed;
    },
  });

  return useMemo(() => entries.map(entry => {
    const id = plotTarget(entry, session);
    const display = id && values.get(id);
    if (!display) return entry;
    return { ...entry, nodeParameters: { ...entry.nodeParameters, ...display } };
  }), [entries, session, values]);
}
