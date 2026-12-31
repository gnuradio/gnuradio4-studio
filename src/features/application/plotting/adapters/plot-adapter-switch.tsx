import type { PlotAdapterProps } from '../model/types';
import { TimeseriesUplotAdapter } from './timeseries-uplot-adapter';
import { WaterfallCanvasAdapter } from './waterfall-canvas-adapter';

export function PlotAdapterSwitch(props: PlotAdapterProps) {
  switch (props.spec.kind) {
    case 'waterfall': return <WaterfallCanvasAdapter {...props} />;
    case 'timeseries':
    case 'histogram': return <TimeseriesUplotAdapter {...props} />;
  }
}
