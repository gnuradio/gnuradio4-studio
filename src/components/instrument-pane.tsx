import { createContext, useState, type ReactNode } from 'react';

// Plots in an instrument can share its title bar. Other hosts keep their own toolbar.
export const InstrumentTools = createContext<HTMLDivElement | null>(null);

export function InstrumentPane({ title, action, children }: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  return <>
    <header className="instrument-bar">
      {title}
      <div className="ml-auto empty:hidden" ref={setTools} />
      {action}
    </header>
    <div className="instrument-body">
      <InstrumentTools.Provider value={tools}>{children}</InstrumentTools.Provider>
    </div>
  </>;
}
