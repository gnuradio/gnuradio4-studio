import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { claimDisplay } from './display-owner';
import { snapshots } from './snapshot-hub';
import { useAudioSessionStore } from '../audio/audio-session-store';

export function OwnedDisplay({ ownerKey, children }: { ownerKey?: string; children: ReactNode }) {
  const [state, setState] = useState<'waiting' | 'active' | 'moved' | 'failed'>('waiting');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ownerKey) return;
    const stop = () => {
      snapshots.dispose();
      useAudioSessionStore.getState().cleanupMissingSessions(new Set());
    };
    let active = false;
    const release = claimDisplay(ownerKey, () => {
      active = true;
      setState('active');
    }, () => {
      flushSync(() => setState('moved'));
      stop();
      active = false;
    }, () => setState('failed'));
    return () => {
      if (active) stop();
      release();
    };
  }, [attempt, ownerKey]);
  if (!ownerKey || state === 'active') return children;
  return (
    <div role="status" className="p-4 text-sm text-slate-300">
      {state === 'waiting' ? 'Waiting for display ownership…'
        : state === 'moved' ? 'Display moved to another window.' : 'Display handoff timed out.'}
      {state !== 'waiting' && <button type="button" className="ml-3 underline" onClick={() => {
        setState('waiting');
        setAttempt(value => value + 1);
      }}>Show here</button>}
    </div>
  );
}
