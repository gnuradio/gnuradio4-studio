import { useEffect, useState } from 'react';

export function Fullscreen({ display = false }: { display?: boolean }) {
  const [active, setActive] = useState(Boolean(document.fullscreenElement));
  const [error, setError] = useState(false);
  useEffect(() => {
    const changed = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  const native = display && window.gr4StudioShell?.presentation;
  return <button className="inspector-button whitespace-nowrap" title="Toggle fullscreen" onClick={async () => {
    try {
      if (native) await native('fullscreen');
      else if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setError(false);
    } catch { setError(true); }
  }}>{error ? 'Fullscreen unavailable' : active ? 'Exit fullscreen' : native ? 'Toggle fullscreen' : 'Fullscreen'}</button>;
}
