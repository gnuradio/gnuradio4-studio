import { useContext, useLayoutEffect, useRef } from 'react';
import { InstrumentTools } from '../../components/instrument-pane';

export type Surface = { body: HTMLDivElement; tools: HTMLDivElement };

export function InstrumentSlot({ surface }: { surface: Surface }) {
  const ref = useRef<HTMLDivElement>(null);
  const tools = useContext(InstrumentTools);
  useLayoutEffect(() => {
    ref.current?.append(surface.body);
    tools?.append(surface.tools);
    return () => { surface.body.remove(); surface.tools.remove(); };
  }, [surface, tools]);
  return <div ref={ref} className="contents" />;
}
