import { useLayoutEffect, useState } from 'react';
import { InstrumentSlot, type Surface } from './instrument-slot';
import { createPortal } from 'react-dom';
import { InstrumentTools } from '../../components/instrument-pane';
import type { useInstrumentPlan } from '../application/plan-instruments';

type Instruments = ReturnType<typeof useInstrumentPlan>;
// Reparent only DOM containers when a split changes its shape. The portal
// stays keyed by panel, so views, gestures and subscriptions keep their
// lifetimes. A detached window deliberately owns a separate mount.
export function useInstrumentSurfaces(instruments: Instruments, select: (id: string) => void) {
  const [surfaces] = useState(() => new Map<string, Surface>());
  const slots: Instruments = new Map();
  const views = [];
  for (const [id, instrument] of instruments) {
    let surface = surfaces.get(id);
    if (!surface) {
      surface = { body: document.createElement('div'), tools: document.createElement('div') };
      surface.body.className = 'contents';
      surface.body.addEventListener('focusin', () => select(id));
      surface.body.addEventListener('pointerdown', () => select(id), true);
      surfaces.set(id, surface);
    }
    slots.set(id, { ...instrument, content: <InstrumentSlot surface={surface} /> });
    views.push(createPortal(<InstrumentTools.Provider value={surface.tools}>
      {instrument.content}
    </InstrumentTools.Provider>, surface.body, id));
  }
  useLayoutEffect(() => {
    for (const id of surfaces.keys()) if (!instruments.has(id)) surfaces.delete(id);
  });
  return { slots, views };
}
