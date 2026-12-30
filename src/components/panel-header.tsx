import { PropsWithChildren } from 'react';

type PanelHeaderProps = PropsWithChildren<{ title: string }>;

export function PanelHeader({ title, children }: PanelHeaderProps) {
  return (
    <div className="h-9 shrink-0 pl-3 pr-1 border-b border-border flex items-center justify-between bg-panel">
      <h2 className="text-base font-semibold text-slate-200">{title}</h2>
      {children}
    </div>
  );
}
