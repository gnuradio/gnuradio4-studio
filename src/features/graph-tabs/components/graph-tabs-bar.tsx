import { handleNavigationKey, scrollHorizontally, useRevealCurrent } from '../../../components/navigation-scroll';
import type { GraphTab } from '../store/graphTabsStore';
import { ThemeManager } from '../../themes/theme-manager';

type GraphTabsBarProps = {
  tabs: GraphTab[];
  activeTabId: string | null;
  sessionByTabId: Record<string, { sessionId: string; status?: string }>;
  onSelectTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTab: (tabId: string) => void;
  onOpenSessions?: () => void;
  canCreate?: boolean;
};

export function GraphTabsBar({
  tabs,
  activeTabId,
  sessionByTabId,
  onSelectTab,
  onCreateTab,
  onCloseTab,
  onOpenSessions,
  canCreate = true,
}: GraphTabsBarProps) {
  const { viewport, current } = useRevealCurrent<HTMLDivElement>(activeTabId);

  return (
    <div className="flex h-9 shrink-0 items-center border-b border-border bg-panelAlt px-2" onKeyDown={handleNavigationKey}>
      <nav
        ref={viewport}
        aria-label="Documents"
        className="navigation-scroll document-strip -mb-px flex h-full min-w-0 items-end self-end"
        onWheel={scrollHorizontally}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const linkedSession = sessionByTabId[tab.id];
          return (
            <div
              key={tab.id}
              ref={isActive ? current : null}
              className="document-tab"
              data-active={isActive}
            >
              <button
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className="flex h-full items-center gap-1.5 pl-2.5 pr-1.5 text-sm"
                title={tab.title}
                aria-description={[tab.isDirty && 'Unsaved changes', linkedSession && `${linkedSession.sessionId} (${linkedSession.status ?? 'unknown'})`].filter(Boolean).join(', ') || undefined}
              >
                <span className="max-w-40 truncate">{tab.title}</span>
                {linkedSession && (
                  <span
                    className="max-w-36 truncate rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
                    title={`${linkedSession.sessionId} (${linkedSession.status ?? 'unknown'})`}
                  >
                    {linkedSession.status ?? 'linked'}
                  </span>
                )}
              </button>
              {tab.isDirty && <span className="document-dirty" aria-hidden="true" />}
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => onCloseTab(tab.id)}
                  className="document-close grid h-6 w-6 place-items-center rounded-sm text-slate-300"
                  aria-label={`Close ${tab.title}`}
                  title={`Close ${tab.title}`}
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
                    <path d="M3 3l10 10M13 3 3 13" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={onCreateTab}
        disabled={!canCreate}
        aria-label="New Tab"
        title="New Tab"
        className="mx-1 grid h-7 w-7 shrink-0 place-items-center rounded-sm text-slate-300 hover:bg-hover hover:text-slate-100 disabled:opacity-50"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
          <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>

      <div className="ml-auto" />

      <ThemeManager />

      {onOpenSessions && <button
        type="button"
        onClick={onOpenSessions}
        className="toolbar-button"
      >
        Sessions
      </button>}
    </div>
  );
}
