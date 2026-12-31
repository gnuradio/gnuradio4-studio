import { useEffect, useState } from 'react';
import { decodeScalar } from '../../../../sdk/plotting/data';
import { snapshots } from '../../application/runtime/snapshot-hub';
import type { WorkspaceLiveRendererContext } from './live-renderer-contract';

type ScalarStatusLiveRendererProps = {
  liveContext: WorkspaceLiveRendererContext;
  presentation: 'scalar' | 'status';
};

function formatValue(value: number, unit: string): string {
  const absValue = Math.abs(value);
  const formatted = absValue >= 1000 || (absValue > 0 && absValue < 0.01)
    ? value.toExponential(3)
    : value.toLocaleString(undefined, { maximumFractionDigits: 3 });
  return unit ? `${formatted} ${unit}` : formatted;
}

export function ScalarStatusLiveRenderer({ liveContext, presentation }: ScalarStatusLiveRendererProps) {
  const [rows, setRows] = useState<ReturnType<typeof decodeScalar>['readings']>([]);
  const [error, setError] = useState<string>();
  const source = liveContext.binding.source;
  const running = liveContext.executionState === 'running';

  useEffect(() => {
    if (!running || !source) return;
    function fail(reason: unknown) {
      setRows([]);
      setError(String(reason));
    }
    let receipt: number | undefined;
    const timer = setInterval(() => {
      if (receipt && Date.now() - receipt > Math.max(3000, 5 * (source.updateMs ?? 500)))
        fail('Stale · last reading ' + Math.floor((Date.now() - receipt) / 1000) + ' s ago');
    }, 1000);
    const release = snapshots.subscribe(source, {
      frame(frame) {
        const { readings, sequence } = decodeScalar(frame.json());
        if (sequence !== undefined) frame.reportSequence(sequence);
        receipt = readings.length ? frame.receivedAt : undefined;
        setRows(readings);
        setError(undefined);
      },
      status(state, message) {
        if (state !== 'open') receipt = undefined;
        if (state !== 'open') fail(message || (state === 'retrying' ? 'Reconnecting…' : 'Connecting…'));
      },
      error: fail,
    });
    return () => { clearInterval(timer); release(); };
  }, [source, running]);

  const status = !running ? 'Session is not running.' : !source ? liveContext.binding.reason ?? 'No active stream.'
    : error ?? (!rows.length ? 'Waiting for scalar values…' : undefined);
  return (
    <div className="h-full min-h-0 overflow-auto px-1">
      {status ? <p role="status" className="break-words text-sm">{status}</p> : rows.map((row, index) => {
        const label = row.label ?? `Channel ${index + 1}`;
        return <div key={index} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-700 px-2 py-1">
          <span className="truncate text-sm" title={label}>{label}</span>
          <span className={presentation === 'scalar' ? 'font-mono text-2xl' : 'font-mono text-base'} title={String(row.value)}>
            {formatValue(row.value, row.unit ?? '')}
          </span>
        </div>;
      })}
    </div>
  );
}
