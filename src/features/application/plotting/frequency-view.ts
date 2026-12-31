import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LinkContext, constrain, frequencyGrid, type AxisState, type Coordination, type Span } from '../coordination';
import type { PlotDataFrame, PlotRuntimeBinding, PlotViewSpec } from './model/types';

export function useFrequencyView(spec: PlotViewSpec, frame: PlotDataFrame, binding?: PlotRuntimeBinding) {
  const link = useContext(LinkContext);
  const group = link?.group;
  const execution = binding?.source?.legacy ? undefined : binding?.source?.execution;
  const decoder = binding?.decoderId;
  const supported = frame.image
    ? decoder === 'waterfall-rows-binary-v1' || decoder === 'waterfall-spectrum-binary-v1' || decoder === 'waterfall-spectrum-json-v1'
    : decoder === 'spectrum-binary-v1' || decoder === 'dataset-xy-json-v1';
  const enabled = supported && (!!group || !!frame.image) && !!execution && frame.meta?.state === 'ready' && spec.xMode === 'frequency';
  // Binary spectrum v1 explicitly carries centerHz and spanHz. JSON XY
  // without declared units is never inferred from a title or numeric extent.
  const bins = frame.image?.xAxis ?? frame.series?.[0]?.x;
  const unit = frame.image ? frame.image.axisUnit : decoder === 'spectrum-binary-v1' ? 'Hz' : frame.meta?.axisMetadata?.axisUnit;
  const grid = useMemo(() => enabled ? frequencyGrid('linear-frequency', unit, bins) : undefined, [bins, unit, enabled]);
  const key = grid && JSON.stringify([execution, group, grid.min, grid.max, grid.count]);
  const handle = useRef<ReturnType<Coordination['axis']>>();
  const [state, setState] = useState<AxisState & { key: string }>();
  const links = link?.links;
  useLayoutEffect(() => {
    if (!grid || !links || !key || !execution || !group) {
      setState(undefined);
      return;
    }
    handle.current = links.axis(group, execution, grid, next => setState({ ...next, key }));
    return () => {
      handle.current?.leave();
      handle.current = undefined;
    };
    // The scalar key covers the complete validated grid, even when snapshots
    // allocate fresh arrays. Do not leave and rejoin on every measurement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [links, key]);
  const current = key && state?.key === key ? state : undefined;
  return {
    group, grid, view: current?.view ?? grid, cursor: current?.cursor, peers: current?.peers ?? 0,
    zoom: (span?: Span) => {
      if (!key || !grid) return;
      if (group) handle.current?.zoom(span ?? grid);
      else setState({ key, view: span ? constrain(span, grid) : grid, peers: 0 });
    },
    point: (hz?: number) => handle.current?.point(hz),
  };
}

export const FrequencyView = createContext<ReturnType<typeof useFrequencyView> | undefined>(undefined);
