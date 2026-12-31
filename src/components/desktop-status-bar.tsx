import { executeStudioCommand } from '../lib/commands/studio-commands';
import type { BackendMode } from '../lib/runtime-config';
import { StatusBadge } from './status-badge';

type Props = {
  message?: string;
  backendMode: BackendMode;
  controlPlaneBaseUrl: string;
  connectionStatus: 'idle' | 'loading' | 'connected' | 'error';
};

export function DesktopStatusBarContent({ backendMode, controlPlaneBaseUrl, connectionStatus, message }: Props) {
  const mode = backendMode === 'local' ? 'Local backend' : backendMode === 'remote' ? 'Remote backend' : 'Backend';
  return (
    <>
      <details className="relative shrink-0" onBlur={e => { e.currentTarget.open = false; }}
        onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}>
        <summary title={controlPlaneBaseUrl} className="flex cursor-pointer items-center gap-2 rounded px-1 hover:bg-slate-800">
          {mode} <StatusBadge status={connectionStatus} />
        </summary>
        <div className="absolute bottom-full z-40 mb-1 w-max max-w-[80vw] break-all rounded border border-border bg-panel p-3 text-sm text-slate-100 shadow-lg">
          {controlPlaneBaseUrl}
        </div>
      </details>
      <span role="status" title={message} className="min-w-0 truncate">{message}</span>
      <button type="button" onClick={() => executeStudioCommand('sessions')} className="ml-auto rounded px-2 py-1 hover:bg-slate-800">Sessions</button>
    </>
  );
}
