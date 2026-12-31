import { waterfallHover, waterfallScale } from './waterfall-geometry';
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createWaterfall, paletteGradient, type Palette } from '../../../../../sdk/plotting/waterfall-entry';
import type { PlotAdapterProps, PlotImageFrame } from '../model/types';

function waterfallPalette(name?: string): Palette {
  switch (name?.trim().toLowerCase()) {
    case 'gray':
    case 'grey':
    case 'grayscale': return 'grayscale';
    case 'viridis': return 'viridis';
    default: return 'turbo';
  }
}

function formatValue(value: number): string {
  if (!Number.isFinite(value)) {
    return 'n/a';
  }
  if (value === 0) return '0';
  if (Math.abs(value) >= 1000 || Math.abs(value) < 0.01) {
    return value.toExponential(2);
  }
  return value.toFixed(2);
}

export function WaterfallCanvasAdapter({ spec, frame, width, height }: PlotAdapterProps) {
  const applied = useRef<PlotImageFrame['history']>();
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<ReturnType<typeof createWaterfall>>();
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const image = frame.image;
  const palette = waterfallPalette(spec.colorMap ?? image?.colorMap);
  const [ratio, setRatio] = useState(window.devicePixelRatio || 1);
  useLayoutEffect(() => {
    const viewport = host.current?.ownerDocument.defaultView ?? window;
    const resolution = viewport.matchMedia(`(resolution: ${ratio}dppx)`);
    const update = () => setRatio(viewport.devicePixelRatio || 1);
    update();
    resolution.addEventListener('change', update);
    return () => resolution.removeEventListener('change', update);
  }, [ratio]);

  useLayoutEffect(() => {
    const mounted = createWaterfall(host.current!, { palette, borrow: true });
    applied.current = undefined;
    plot.current = mounted;
    return () => {
      mounted.destroy();
      plot.current = undefined;
    };
  }, [palette]);
  useLayoutEffect(() => {
    plot.current?.resize(host.current!.clientWidth, host.current!.clientHeight, ratio);
  }, [width, height, ratio, palette]);
  useLayoutEffect(() => {
    if (!image || !plot.current) return;
    const { history, width: columns, height: rows } = image;
    const range = [image.minValue ?? 0, image.maxValue ?? 1] as const;
    if (!history) {
      plot.current.setFrame({ columns, rows, values: image.values, range });
    } else {
      const last = applied.current;
      const count = last && last.generation === history.generation ? history.end - last.end : Infinity;
      if (!count) return;
      if (count > 0 && count <= history.rows.length) {
        // A slow pane can catch up from shared history in one draw.
        let batch = image.values;
        if (!(batch instanceof Float32Array) || batch.length !== columns * count) {
          batch = new Float32Array(count * columns);
          const start = history.rows.length - count;
          for (let i = 0; i < count; i++) batch.set(history.rows[start + i], i * columns);
        }
        plot.current.appendRows(batch, range);
      } else {
        const values = new Float32Array(rows * columns);
        const padding = rows - history.rows.length;
        values.fill(NaN, 0, padding * columns);
        history.rows.forEach((row, i) => values.set(row, (padding + i) * columns));
        plot.current.setFrame({ columns, rows, values, range });
      }
    }
    applied.current = history;
  }, [image, palette]);

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setPointer({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
    }
  }

  // Read the same immutable snapshot being rendered, including its exact bin centers.
  const hover = image && pointer ? waterfallHover(image, pointer.x, pointer.y) : null;
  const ticks = image && waterfallScale(image);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col px-2 pb-1 text-xs tabular-nums">
      <div className="flex shrink-0 flex-wrap justify-between gap-1">
        <span>{ticks?.start}</span><span className="truncate">{ticks?.label}</span><span>{ticks?.end}</span>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="h-full w-full bg-slate-800 [&>canvas]:!h-full [&>canvas]:!w-full"
          tabIndex={0} aria-label="Waterfall. Arrow keys inspect bins and rows."
          onKeyDown={event => {
            if (!image || !event.key.startsWith('Arrow')) return;
            event.preventDefault();
            event.stopPropagation();
            const column = (hover?.column ?? 0) + Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
            const row = (hover?.row ?? image.height - 1) + Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
            setPointer({ x: (column + .5) / image.width, y: (row + .5) / image.height });
          }}
          onPointerMove={onPointerMove} onPointerLeave={() => setPointer(null)} />
        {image && image.validRows !== undefined && image.validRows < image.height &&
          <div className="pointer-events-none absolute inset-x-0 top-0 grid place-items-center overflow-hidden bg-slate-800 text-slate-200"
            style={{ height: (1 - image.validRows / image.height) * 100 + '%' }}>{image.validRows ? 'Collecting' : 'No observations'} · {image.validRows} / {image.height} rows</div>}
        {image?.history && (image.history.lost > 0 || image.history.reconnects > 0) &&
          <div className="pointer-events-none absolute right-0 top-0 bg-slate-950 px-1 text-amber-300">
            {image.history.lost} known lost · {image.history.reconnects} reconnects</div>}
        {image && hover && <div className="pointer-events-none absolute left-1 top-1 max-w-full rounded bg-slate-950/95 px-2 py-1">
          <div>Bin {hover.column + 1}/{image.width} {image.axisName !== 'Bin' && hover.frequency !== undefined &&
            <span>· {hover.frequency} {image.axisUnit}</span>}</div>
          <div>Row {hover.row + 1}/{image.height} · {Number.isFinite(hover.value)
            ? formatValue(hover.value) + ' ' + (image.signalUnit ?? '') : 'unobserved'}</div>
          {image.history && hover.row >= image.height - image.history.rows.length && <div>
            Epoch {image.history.epoch} · FFT {image.history.end - image.height + hover.row} · average {image.history.averages}
          </div>}
          {image.rowSeconds && <div>{formatValue((image.height - 1 - hover.row) * image.rowSeconds)} s before newest</div>}
        </div>}
      </div>
      {image && <div className="shrink-0">
        <div className="flex h-5 justify-between gap-1">
          <span>↓ newest</span>
          <span className="truncate">{image.validRows === undefined ? 'Coverage unknown' :
            image.validRows + '/' + image.height + ' rows'}
            {image.rowSeconds ? ' · ' + formatValue(image.rowSeconds * (image.validRows ?? 0)) + ' s' : ''}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1" title={palette}>
          <span>{formatValue(image.minValue ?? 0)}</span>
          <span className="h-2 min-w-4 flex-1" style={{ background: paletteGradient(palette) }} />
          <span>{formatValue(image.maxValue ?? 1)} {image.signalUnit ?? '(unit unknown)'}</span>
          <span>{image.autoscale === undefined ? '' : image.autoscale ? 'auto' : 'fixed'}</span>
        </div>
      </div>}
    </div>
  );
}
