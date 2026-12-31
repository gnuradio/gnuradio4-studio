import type { PlotDataFrame, PlotPanelSpec, PlotSeriesFrame } from '../model/types';

type Metadata = NonNullable<PlotDataFrame['meta']>;

// Each publication replaces the entire snapshot. The previous frame remains
// valid while React is still painting it.
export function createPlotFrameController({ kind, view }: Pick<PlotPanelSpec, 'kind' | 'view'>) {
  const domain = kind === 'waterfall' || kind === 'histogram' || view.xMode === 'frequency' ? 'frequency'
    : view.xMode === 'xy' ? undefined : 'time';
  const empty = (): PlotDataFrame => ({ kind, series: [], meta: { state: 'no-data', domain } });
  let frame = empty();
  let sequence = 0;

  function status(state: Metadata['state'], statusMessage?: string, errorKind?: Metadata['errorKind']) {
    if (frame.meta?.state === state && frame.meta?.statusMessage === statusMessage && frame.meta?.errorKind === errorKind) return;
    frame = { ...frame, meta: { ...frame.meta, state, statusMessage, errorKind,
      errorMessage: state === 'error' ? statusMessage : undefined } };
  }

  return {
    getFrame: () => frame,
    reset() { sequence = 0; frame = empty(); },
    setLoading(message?: string) { status('loading', message); },
    setNoData(message?: string) { status('no-data', message); },
    setError(message: string, reason: Metadata['errorKind'] = 'runtime') { status('error', message, reason); },
    ingestSeries(input: PlotSeriesFrame[], emittedAtMs?: number, meta?: Metadata) {
      const limit = view.windowSize ?? -1;
      const start = limit > 0 ? Math.max(0, (input[0]?.y.length ?? 0) - limit) : 0;
      const trim = <T extends PlotSeriesFrame['y']>(values: T) =>
        (Array.isArray(values) ? values.slice(start) : values.subarray(start)) as T;
      const series = start ? input.map(item => ({ ...item, y: trim(item.y), x: item.x && trim(item.x) })) : input;
      const tags = start ? meta?.tags?.flatMap(tag => tag.offset === undefined ? [tag] :
        tag.offset < start ? [] : [{ ...tag, offset: tag.offset - start }]) : meta?.tags;
      frame = { kind, series, meta: { ...meta, tags, domain, sequence: ++sequence, emittedAtMs,
        state: series.some(s => s.y.length) ? 'ready' : 'no-data' } };
    },
    ingestImage(image: NonNullable<PlotDataFrame['image']>, emittedAtMs?: number, meta?: Metadata) {
      frame = { kind, image, meta: { ...meta, domain, sequence: ++sequence, emittedAtMs,
        state: image.values.length && image.validRows !== 0 ? 'ready' : 'no-data' } };
    },
  };
}
