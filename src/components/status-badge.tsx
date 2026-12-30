type Status = 'idle' | 'loading' | 'connected' | 'error';

const labels: Record<Status, string> = {
  idle: 'Idle',
  loading: 'Connecting',
  connected: 'Connected',
  error: 'Connection error',
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <span className="toolbar-status" data-connection-status={status} aria-live="polite">
      {labels[status]}
    </span>
  );
}
