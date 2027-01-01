import { Fullscreen } from '../features/application/fullscreen';
import { ReviewDefaults } from '../features/inspector/review-defaults';
import { OpenDefaults } from '../features/inspector/defaults-context';
import { editDefaults, type Difference } from '../features/inspector/defaults';
import { place } from '../features/graph-document/model/placement';
import { executeStudioCommand, hasDesktopMenus } from '../lib/commands/studio-commands';
import { useDesktopCommands, useStudioCommands } from '../lib/commands/use-studio-commands';
import { DesktopStatusBarContent } from '../components/desktop-status-bar';
import { ControlPlaneDiagnostics } from '../components/control-plane-diagnostics';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { handleNavigationKey, scrollHorizontally, useRevealCurrent } from '../components/navigation-scroll';
import { StudioMark } from '../components/studio-mark';
import { StatusBadge } from '../components/status-badge';
import { WasmBackendPill } from '../components/wasm-backend-pill';
import { BackendConsoleDrawer } from '../components/backend-console-drawer';
import { isControlPlaneWasmEnabled } from '../lib/wasm/control-plane-wasm';
import { editorNodeIdentity } from '../features/graph-editor/model/types';
import { useRuntimePlotSettings } from '../features/application/plotting/use-runtime-plot-settings';
import { nodesForRestart, retainControlChannels } from '../features/application/restart-settings';
import { StandaloneApplication } from '../features/application/standalone-application';
import { OwnedDisplay } from '../features/application/runtime/owned-display';
import { ParameterInstrument } from '../features/workspace/parameter-instrument';
import { editorPanel, visualizationPanel } from '../features/workspace/library-sources';
import { Instruments } from '../features/workspace/instrument-workspace';
import { useAudioSessionStore } from '../features/application/audio/audio-session-store';
import { VariablesView } from '../features/variables/variables-view';
import {
  createDocumentPersistenceService,
  createUntitledDocumentIdentity,
  triggerDownload,
  type PersistenceResult,
  type SourceKind,
} from '../features/document-file/document-persistence-service';
import { serializeEditorSnapshot, STUDIO_UNTITLED_NAME } from '../features/document-file/document-serialization';
import { useDocumentStore } from '../features/document-file/document-store';
import { registerBeforeUnloadUnsavedChangesGuard } from '../features/document-file/unsaved-changes-guard';
import { flushWorkspaceRecovery } from '../features/document-file/workspace-recovery';
import { handleDocumentShortcutKeydown } from '../features/document-file/document-shortcuts';
import {
  buildCapabilityIndicatorText,
  buildDocumentCapabilityDiagnostics,
  buildOpenSuccessMessage,
  buildOpenTooltip,
  buildSaveAsTooltip,
  buildSaveSuccessMessage,
  buildSaveTooltip,
} from '../features/document-file/document-workflow-messaging';
import { dismissUnsupportedBrowserNotice, shouldShowUnsupportedBrowserNotice } from '../features/document-file/unsupported-browser-notice';
import { buildDefaultStudioPlotPalettes } from '../features/application/plotting/model/plot-style';
import { BlockCatalogPanel } from '../features/block-catalog/block-catalog-panel';
import { useBlockCatalogQuery } from '../features/block-catalog/hooks/use-block-catalog-query';
import { BlockPropertiesModal } from '../features/block-properties/block-properties-modal';
import { resolveControlPanelWidgetBindings } from '../features/control-panels/control-panel-binding-resolution';
import { graphDocumentFromEditor } from '../features/graph-document/model/fromEditor';
import { GraphEditorPanel } from '../features/graph-editor/graph-editor-panel';
import { GraphTabsBar } from '../features/graph-tabs/components/graph-tabs-bar';
import { useGraphTabsStore, type EditorSnapshot } from '../features/graph-tabs/store/graphTabsStore';
import { useEditorStore } from '../features/graph-editor/store/editorStore';
import { getVirtualRoutingBlockDetails } from '../features/graph-editor/model/virtual-routing';
import { InspectorPanel } from '../features/inspector/inspector-panel';
import { GlobalSessionsDrawer } from '../features/runtime-session/components/global-sessions-drawer';
import { propagateRuntimeSettings, supersedeExpressions, type VariableEdit } from '../features/runtime-session/model/propagate-runtime-settings';
import { executionKey, sessionKey, streamSource } from '../features/runtime-session/model/stream-identity';
import { resolveCurrentSessionStudioBindingView } from '../features/runtime-session/model/runtime-binding-resolution';
import { settingsExecutionId, useRuntimeSessionStore } from '../features/runtime-session/store/runtimeSessionStore';
import { buildCurrentGraphSubmissionFromEditorSnapshot } from '../features/runtime-submission/model/current-graph-submission';
import { appendTransportContract } from '../features/workspace/model/declarative-authoring';
import { variableReadback } from '../features/application/runtime/variable-readback';
import { PanelHost } from '../features/application/panel-host';
import { planPanel } from '../features/application/panel-plan';
import type { BindingGraph } from '../features/application/runtime/named-bindings';
import type { StudioDataPanelSpec } from '../features/graph-document/model/studio-workspace';
import { validatePatch } from '../features/runtime-session/model/scoped-settings';
import type { RuntimeSettingsObject } from '../lib/api/block-settings';
import { keepEditor, type BlockEditor } from '../features/workspace/editor-windows';
import { useInstrumentWindows } from '../features/workspace/instrument-windows';
import { ExtensionAuthoring } from '../features/workspace/extension-authoring';
import type { WorkspacePanelViewModel } from '../features/workspace/workspace-view';
import { resolveGraphPorts } from '../features/ports/model/resolveGraphPorts';
import { resolveGraphVariables } from '../features/variables/model/resolveGraphVariables';
import { buildEffectiveRenderedStudioLayout, shouldShowPanelInRenderedLayout } from '../features/workspace/model/layout';
import { buildDisambiguatedPanelTitles } from '../features/workspace/model/panel-titles';
import {
  addControlWidgetToPanels,
  buildControlWidgetDraft,
  renameControlPanelTitle,
  moveControlWidgetInPanel,
  removeControlWidgetFromPanel,
  removeControlWidgetsBoundToVariable,
  moveControlWidgetToPanel,
  updateControlWidgetInputKind,
  updateControlWidgetLabel,
  updateControlWidgetSliderConfig,
  updateControlPanelWidgetLayout,
} from '../features/control-panels/control-panel-authoring';
import { PlotStyleModal } from '../features/workspace/plot-style-modal';
import {
  allocateWorkspaceId,
  type ApplicationMode,
  type StudioLayoutSpec,
  type StudioControlWidgetSliderConfig,
  type StudioPlotStyleConfig,
  type StudioVariable,
} from '../features/graph-document/model/studio-workspace';
import { getBlockDetails, type BlockDetails } from '../lib/api/block-details';
import { getSession, type SessionRecord } from '../lib/api/sessionsApi';
import type { ExpressionBinding } from '../features/variables/model/types';
import { config } from '../lib/config';
import { isDescriptorBasedBindingFamily } from '../features/graph-editor/runtime/studio-managed-runtime-authoring';
import {
  buildDisplayApplicationUrl,
  clearDisplayLaunch,
  subscribeToDisplayApplicationCommands,
  writeDisplayApplicationLaunchSnapshot,
} from '../features/application/runtime/display-application-launch';
import { effectiveApplicationMode } from '../features/application/runtime/application-mode';
import { SidePanelToggleButton } from '../components/side-panel-toggle-button';
import { getStudioShellGridTemplate } from './side-panel-layout';
import { createRecentDocuments, type RecentDocument } from '../features/document-file/recent-documents';
import { RecentDocumentsDialog } from '../features/document-file/recent-documents-dialog';
import { RecentDocumentsMenu } from '../features/document-file/recent-documents-menu';
import { useRecentDocuments } from '../features/document-file/use-recent-documents';

type ConnectionStatus = 'idle' | 'loading' | 'connected' | 'error';
const studioViews = [
  { command: 'graph', label: 'Graph', title: undefined },
  { command: 'variables', label: 'Variables', title: undefined },
  { command: 'workspace', label: 'Design', title: 'Layout Editor' },
  { command: 'application', label: 'Operate', title: 'In-app' },
] as const;
type CenterViewMode = typeof studioViews[number]['command'];
type LaunchableApplicationMode = Extract<ApplicationMode, 'new_tab' | 'popout'>;
type PendingDestructiveAction = { type: 'close-tab'; tabId: string } | null;

function getSubmissionContent(snapshot: EditorSnapshot, blockDetailsByType: ReadonlyMap<string, BlockDetails>): string | null {
  try {
    return buildCurrentGraphSubmissionFromEditorSnapshot(snapshot, { blockDetailsByType }).content;
  } catch {
    return null;
  }
}

function runButtonTitle(runIntent: 'none' | 'create-session' | 'replace-session-from-edits' | 'start-linked-session'): string {
  if (runIntent === 'create-session') {
    return 'Run: create and start a new session from the current graph';
  }
  if (runIntent === 'replace-session-from-edits') {
    return 'Run: replace the linked session with a new one from the current graph';
  }
  if (runIntent === 'start-linked-session') {
    return 'Run: start the linked session';
  }
  return 'Run / Play';
}

function getConnectionStatus(query: ReturnType<typeof useBlockCatalogQuery>): ConnectionStatus {
  if (query.isError) {
    return 'error';
  }
  if (query.isPending || query.fetchStatus === 'fetching') {
    return 'loading';
  }
  if (query.isSuccess) {
    return 'connected';
  }
  return 'idle';
}

function buildEffectiveParameterValues(
  nodeParameters: Record<string, { value: string }>,
  details?: BlockDetails,
): Record<string, string> {
  if (!details) {
    return Object.entries(nodeParameters).reduce<Record<string, string>>((acc, [name, draft]) => {
      acc[name] = draft.value;
      return acc;
    }, {});
  }

  const fromDefaults = details.parameters.reduce<Record<string, string>>((acc, parameter) => {
    if (parameter.defaultValue !== undefined) acc[parameter.name] = parameter.defaultValue;
    return acc;
  }, {});

  Object.entries(nodeParameters).forEach(([name, draft]) => {
    fromDefaults[name] = draft.value;
  });

  return fromDefaults;
}

function stringifyResolvedParameterValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return typeof value === 'string' ? value : String(value);
}

function buildResolvedParameterValues(
  parameterValues: Record<string, string>,
  resolvedParameters: ReturnType<typeof resolveGraphVariables>['parametersByNodeId'][string] | undefined,
): Record<string, string> {
  if (!resolvedParameters) {
    return parameterValues;
  }

  const resolvedValues = { ...parameterValues };
  Object.entries(resolvedParameters).forEach(([name, resolvedParameter]) => {
    if (resolvedParameter.state !== 'resolved') {
      return;
    }
    resolvedValues[name] = stringifyResolvedParameterValue(resolvedParameter.value);
  });
  return resolvedValues;
}

function isPristineUntitledTab(tab: ReturnType<typeof useGraphTabsStore.getState>['tabs'][number]): boolean {
  return tab.document.isUntitled && !tab.document.isDirty && tab.snapshot.nodes.length === 0 && tab.snapshot.edges.length === 0;
}

export function StudioPage() {
  const standalone = typeof window !== 'undefined' && window.gr4StudioShell?.startup === 'app';
  const desktopMenus = hasDesktopMenus();
  const [renameDocument, setRenameDocument] = useState<{ tabId: string; name: string } | null>(null);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false);
  const persistenceService = useMemo(() => createDocumentPersistenceService(), []);
  const recentDocuments = useMemo(() => createRecentDocuments(window), []);
  const [isRecentDocumentsOpen, setIsRecentDocumentsOpen] = useState(false);
  const blockCatalogQuery = useBlockCatalogQuery();
  const connectionStatus = getConnectionStatus(blockCatalogQuery);

  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [centerViewByTabId, setCenterViewByTabId] = useState<Record<string, CenterViewMode>>({});
  const [isSessionsDrawerOpen, setIsSessionsDrawerOpen] = useState(false);
  const [catalogSearchFocusToken, setCatalogSearchFocusToken] = useState(0);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [compact, setCompact] = useState(false);
  const [compactLeft, setCompactLeft] = useState(true);
  const [compactRight, setCompactRight] = useState(true);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1200px)');
    const resize = () => setCompact(narrow.matches);
    resize();
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  }, []);
  const [plotStyleEditorPanelId, setPlotStyleEditorPanelId] = useState<string | null>(null);
  const [pendingDestructiveAction, setPendingDestructiveAction] = useState<PendingDestructiveAction>(null);
  const [runtimeVariableOverridesByTabId, setRuntimeVariableOverridesByTabId] = useState<
    Record<string, { sessionId: string; executionId: string; edit: VariableEdit; valuesByName: Record<string, ExpressionBinding> }>
  >({});
  const [showUnsupportedNotice, setShowUnsupportedNotice] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    return shouldShowUnsupportedBrowserNotice(useDocumentStore.getState().capabilities, window.localStorage);
  });
  const displayLaunchWindowRef = useRef<Window | null>(null);
  const editorBoundTabIdRef = useRef<string | null>(null);
  const pendingEditorLoadRef = useRef<{ tabId: string; contentHash: string } | null>(null);

  const documentName = useEditorStore((state) => state.documentName);
  const documentDescription = useEditorStore((state) => state.documentDescription);
  const schedulerId = useEditorStore((state) => state.schedulerId);
  const studioPanels = useEditorStore((state) => state.studioPanels);
  const studioVariables = useEditorStore((state) => state.studioVariables);
  const workspaces = useEditorStore(state => state.workspaces);
  const studioLayout = useEditorStore((state) => state.studioLayout);
  const studioPlotPalettes = useEditorStore((state) => state.studioPlotPalettes);
  const application = useEditorStore((state) => state.application);
  const addVariable = useEditorStore((state) => state.addVariable);
  const updateVariable = useEditorStore((state) => state.updateVariable);
  const removeVariable = useEditorStore((state) => state.removeVariable);
  const nodes = useEditorStore((state) => state.nodes);
  const edges = useEditorStore((state) => state.edges);
  const replaceGraph = useEditorStore((state) => state.replaceGraph);

  const setStudioPanels = useEditorStore((state) => state.setStudioPanels);
  const setStudioPlotPalettes = useEditorStore((state) => state.setStudioPlotPalettes);

  const tabs = useGraphTabsStore((state) => state.tabs);
  const activeTabId = useGraphTabsStore((state) => state.activeTabId);
  const initializedTabs = useGraphTabsStore((state) => state.initialized);
  const recoveryWarning = useGraphTabsStore((state) => state.recoveryWarning);
  const recoveryArchive = useGraphTabsStore((state) => state.recoveryArchive);
  const initializeFromSnapshot = useGraphTabsStore((state) => state.initializeFromSnapshot);
  const createTab = useGraphTabsStore((state) => state.createTab);
  const updateTabSnapshot = useGraphTabsStore((state) => state.updateTabSnapshot);
  const setTabDocument = useGraphTabsStore((state) => state.setTabDocument);
  const patchTabDocument = useGraphTabsStore((state) => state.patchTabDocument);
  const renameTabDocument = useGraphTabsStore((state) => state.renameTabDocument);
  const setActiveTab = useGraphTabsStore((state) => state.setActiveTab);
  const closeTab = useGraphTabsStore((state) => state.closeTab);

  const ensureTabContext = useRuntimeSessionStore((state) => state.ensureTabContext);
  const removeTabContext = useRuntimeSessionStore((state) => state.removeTabContext);
  const setRuntimeActiveTab = useRuntimeSessionStore((state) => state.setActiveTab);
  const runTab = useRuntimeSessionStore((state) => state.runTab);
  const stopSessionForTab = useRuntimeSessionStore((state) => state.stopSessionForTab);
  const deleteSessionForTab = useRuntimeSessionStore((state) => state.deleteSessionForTab);
  const getTabRuntimeView = useRuntimeSessionStore((state) => state.getTabRuntimeView);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function observe() {
      await useRuntimeSessionStore.getState().observeLinkedSessions(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(observe, 1000);
    }
    void observe();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  const runtimeContextsByTabId = useRuntimeSessionStore((state) => state.contextsByTabId);

  const capabilities = useDocumentStore((state) => state.capabilities);
  const isOpening = useDocumentStore((state) => state.isOpening);
  const isSaving = useDocumentStore((state) => state.isSaving);
  const isSaveAsInProgress = useDocumentStore((state) => state.isSaveAsInProgress);
  const documentError = useDocumentStore((state) => state.lastError);
  const documentStatusMessage = useDocumentStore((state) => state.lastStatusMessage);
  const setSaving = useDocumentStore((state) => state.setSaving);
  const setSaveAsInProgress = useDocumentStore((state) => state.setSaveAsInProgress);
  const setOpening = useDocumentStore((state) => state.setOpening);
  const setLastError = useDocumentStore((state) => state.setLastError);
  const setLastStatusMessage = useDocumentStore((state) => state.setLastStatusMessage);
  const { entries: recentEntries, refresh: refreshRecentDocuments } = useRecentDocuments(recentDocuments, setLastError, !standalone);

  const activeTab = useMemo(
    () => (activeTabId ? tabs.find((tab) => tab.id === activeTabId) ?? null : null),
    [activeTabId, tabs],
  );

  const currentSnapshot: EditorSnapshot = useMemo(
    () => ({
      metadata: {
        name: documentName,
        description: documentDescription,
        schedulerId,
        studioPanels,
        studioVariables,
        studioLayout,
        workspaces,
        studioPlotPalettes,
        application,
      },
      nodes,
      edges,
    }),
    [application, documentDescription, documentName, edges, nodes, schedulerId, studioLayout, workspaces, studioPanels, studioPlotPalettes, studioVariables],
  );
  const serializedSnapshot = useMemo(() => serializeEditorSnapshot(currentSnapshot), [currentSnapshot]);
  const activeTabSerializedSnapshot = useMemo(
    () => (activeTab ? serializeEditorSnapshot(activeTab.snapshot) : null),
    [activeTab],
  );
  const replaceEditorFromTabSnapshot = useCallback(
    (tabId: string, snapshot: EditorSnapshot) => {
      pendingEditorLoadRef.current = {
        tabId,
        contentHash: serializeEditorSnapshot(snapshot).contentHash,
      };
      editorBoundTabIdRef.current = tabId;
      replaceGraph(snapshot);
      setEditingBlockId(null);
    },
    [replaceGraph],
  );
  const sessionByTabId = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(runtimeContextsByTabId)
          .filter(([, context]) => Boolean(context.sessionId))
          .map(([tabId, context]) => [
            tabId,
            {
              sessionId: context.sessionId as string,
              status: context.session?.state,
            },
          ]),
      ),
    [runtimeContextsByTabId],
  );

  const uniqueBlockTypes = useMemo(
    () => Array.from(new Set(nodes.map((node) => node.blockTypeId))),
    [nodes],
  );
  const blockDetails = useQueries({
    queries: uniqueBlockTypes.map((blockTypeId) => ({
      queryKey: ['block-details', blockTypeId],
      queryFn: () => {
        const virtualDetails = getVirtualRoutingBlockDetails(blockTypeId);
        return virtualDetails ? Promise.resolve(virtualDetails) : getBlockDetails(blockTypeId);
      },
      staleTime: 60_000,
    })),
    combine: results => ({
      details: results.map(result => result.data),
      failed: results.findIndex(result => result.isError),
    }),
  });
  const blockDetailsByType = useMemo(() => {
    const map = new Map<string, BlockDetails>();
    uniqueBlockTypes.forEach((blockTypeId, index) => {
      const details = blockDetails.details[index];
      if (details) {
        map.set(blockTypeId, details);
      }
    });
    return map;
  }, [blockDetails, uniqueBlockTypes]);
  const currentSubmissionContent = useMemo(
    () => getSubmissionContent(currentSnapshot, blockDetailsByType),
    [blockDetailsByType, currentSnapshot],
  );
  const runtimeView = activeTabId ? getTabRuntimeView(activeTabId, currentSubmissionContent, schedulerId, nodes) : null;
  const activeRuntimeContext = activeTabId ? runtimeContextsByTabId[activeTabId] : null;
  const executionId = settingsExecutionId(activeRuntimeContext);
  const variableTargetsKnown = Boolean(executionId && currentSubmissionContent && activeRuntimeContext?.submittedNodeIdentities &&
    runtimeView?.graphDriftState === 'in-sync');
  const [review, setReview] = useState<{ tabId: string; execution: string; block?: string }>();
  const [undo, setUndo] = useState<{ tabId: string; rows: Difference[] }>();
  const closeReview = useCallback(() => setReview(undefined), []);
  const applied = useCallback((rows: Difference[]) => {
    if (activeTabId) setUndo({ tabId: activeTabId, rows });
    setLastStatusMessage('Defaults updated in the document. Save to keep them on disk.');
  }, [activeTabId, setLastStatusMessage]);
  function undoDefaults() {
    if (!undo || undo.tabId !== activeTabId) return;
    try {
      useEditorStore.setState(state => ({ nodes: editDefaults(state.nodes, undo.rows, true) }));
      setLastStatusMessage('Undid the defaults update in the document.');
      setUndo(undefined);
    } catch (error) { setLastError(String(error)); }
  }
  const runError = activeRuntimeContext?.lastActionStatus === 'error' || activeRuntimeContext?.session?.state === 'error' ||
    (!activeRuntimeContext?.sessionId && activeRuntimeContext?.lastError)
    ? activeRuntimeContext?.lastError ?? activeRuntimeContext?.session?.lastError : null;
  const activeExecution = activeRuntimeContext?.session?.state === 'running' && runtimeView?.executionState === 'running'
    ? executionKey(activeRuntimeContext.session) : undefined;
  useEffect(() => {
    if (standalone && activeExecution) return retainControlChannels(activeExecution, nodes);
  }, [standalone, activeExecution, nodes]);
  function openDefaults(block?: string) {
    if (activeExecution && activeTabId) setReview({ tabId: activeTabId, execution: activeExecution, block });
  }
  useEffect(() => {
    if (review && (review.tabId !== activeTabId || review.execution !== activeExecution)) closeReview();
  }, [review, activeExecution, activeTabId, closeReview]);
  const resolvedGraph = useMemo(
    () => resolveGraphVariables(serializedSnapshot.document),
    [serializedSnapshot.document],
  );
  const portsByNode = useMemo(
    () => resolveGraphPorts(nodes, edges, blockDetailsByType, resolvedGraph.parametersByNodeId),
    [nodes, edges, blockDetailsByType, resolvedGraph.parametersByNodeId],
  );
  const activeRuntimeVariableOverrides = useMemo(() => {
    if (!activeTabId || !activeRuntimeContext?.sessionId) {
      return {};
    }

    const overrides = runtimeVariableOverridesByTabId[activeTabId];
    if (!overrides || overrides.sessionId !== activeRuntimeContext.sessionId || overrides.executionId !== executionId) {
      return {};
    }
    return overrides.valuesByName;
  }, [activeRuntimeContext?.sessionId, activeTabId, executionId, runtimeVariableOverridesByTabId]);
  const runtimeResolvedGraph = useMemo(
    () =>
      resolveGraphVariables(serializedSnapshot.document, {
        variableOverridesByName: activeRuntimeVariableOverrides,
      }),
    [activeRuntimeVariableOverrides, serializedSnapshot.document],
  );
  const resolvedGraphForRuntime = activeRuntimeContext?.sessionId ? runtimeResolvedGraph : resolvedGraph;
  const handleCreateVariable = useCallback(() => {
    addVariable();
  }, [addVariable]);
  const handleUpdateVariable = useCallback(
    (variableId: string, patch: Partial<Pick<StudioVariable, 'name' | 'binding' | 'argument'>>) => {
      updateVariable(variableId, patch);
    },
    [updateVariable],
  );
  const updateVariableValueByName = useCallback(
    (variableName: string, binding: StudioVariable['binding']) => {
      const targetVariable = studioVariables.find((variable) => variable.name === variableName);
      if (!targetVariable || targetVariable.binding.kind === 'expression') {
        return;
      }

      if (activeTabId && activeRuntimeContext?.sessionId && runtimeView?.executionState === 'running') {
        if (!executionId || !variableTargetsKnown) return;
        setRuntimeVariableOverridesByTabId((current) => {
          const existing = current[activeTabId];
          const valuesByName =
            existing && existing.sessionId === activeRuntimeContext.sessionId && existing.executionId === executionId
              ? existing.valuesByName
              : {};
          const previous = valuesByName[variableName];
          const repeated = binding.kind === 'literal'
            ? previous?.kind === 'literal' && previous.value === binding.value
            : previous?.kind === 'expression' && previous.expr === binding.expr;
          return {
            ...current,
            [activeTabId]: {
              sessionId: activeRuntimeContext.sessionId as string,
              executionId,
              edit: { variable: variableName, repeated },
              valuesByName: {
                ...valuesByName,
                [variableName]: binding,
              },
            },
          };
        });
        return;
      }

      if (activeRuntimeContext?.sessionId && runtimeView?.executionState !== 'stopped') return;
      updateVariable(targetVariable.id, { binding });
    },
    [activeRuntimeContext, activeTabId, executionId, runtimeView?.executionState, studioVariables, updateVariable, variableTargetsKnown],
  );
  const queryClient = useQueryClient();
  const expressionHistory = useRuntimeSessionStore(state => state.expressionHistory);
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    return subscribeToDisplayApplicationCommands((command) => {
      if (command.type === 'settings-accepted') {
        const context = useRuntimeSessionStore.getState().contextsByTabId[command.sourceTabId];
        if (context?.sessionId !== command.sessionId || settingsExecutionId(context) !== command.executionId) return;
        supersedeExpressions(expressionHistory, context.submittedNodeIdentities, command, command.names);
        void queryClient.invalidateQueries({
          queryKey: ['runtime-block-settings', command.sessionId, command.uniqueName, command.executionId],
        });
        return;
      }
      if (!activeExecution || command.execution !== activeExecution || command.sourceTabId !== activeTabId) {
        return;
      }
      updateVariableValueByName(command.variableName, command.binding);
    });
  }, [activeExecution, activeTabId, expressionHistory, queryClient, updateVariableValueByName]);
  useEffect(() => {
    setRuntimeVariableOverridesByTabId((current) => {
      let changed = false;
      const next: typeof current = {};

      Object.entries(current).forEach(([tabId, overrides]) => {
        const context = runtimeContextsByTabId[tabId];
        if (context?.sessionId === overrides.sessionId && context.session?.executionId === overrides.executionId) {
          next[tabId] = overrides;
          return;
        }
        changed = true;
      });

      return changed ? next : current;
    });
  }, [runtimeContextsByTabId]);
  const variableControlNames = useMemo(() => {
    const names = new Set<string>();
    studioPanels.forEach((panel) => {
      if (panel.kind !== 'control') {
        return;
      }
      panel.widgets.forEach((widget) => {
        if (widget.binding.kind === 'variable') {
          names.add(widget.binding.variableName);
        }
      });
    });
    return names;
  }, [studioPanels]);
  const handleCreateVariableControl = useCallback(
    (variableName: string, inputValue?: string) => {
      const resolvedValue = resolvedGraph.variablesByName[variableName]?.value;
      const widget = buildControlWidgetDraft({
        variableName,
        label: variableName,
        initialValue: resolvedValue ?? inputValue ?? '',
      });
      const nextPanels = addControlWidgetToPanels(studioPanels, { widget });
      setStudioPanels(nextPanels);
    },
    [studioPanels, resolvedGraph.variablesByName, setStudioPanels],
  );
  const handleRemoveVariableControl = useCallback(
    (variableName: string) => {
      setStudioPanels(removeControlWidgetsBoundToVariable(studioPanels, variableName));
    },
    [studioPanels, setStudioPanels],
  );
  const effectiveStudioPlotPalettes = useMemo(
    () => (studioPlotPalettes && studioPlotPalettes.length > 0 ? studioPlotPalettes : buildDefaultStudioPlotPalettes()),
    [studioPlotPalettes],
  );
  const applicationMode = standalone ? 'in_app' : effectiveApplicationMode(application?.mode ?? 'in_app', {
    inProcessControlPlane: isControlPlaneWasmEnabled(),
  });
  const displayOwner = activeRuntimeContext?.linkedIdentity;
  const applicationTitle = application?.title?.trim() || activeTab?.document.displayName || documentName || 'Application';
  const activeCenterView: CenterViewMode = activeTabId ? centerViewByTabId[activeTabId] ?? 'graph' : 'graph';
  const workspaceNav = useRevealCurrent<HTMLButtonElement>(activeCenterView);
  const [presenting, setPresenting] = useState(false);
  const presentation = presenting && activeCenterView === 'application';
  useEffect(() => { if (activeCenterView !== 'application') setPresenting(false); }, [activeCenterView]);
  const compactDisplay = compact && activeCenterView === 'application';
  const instrumentsOpen = activeCenterView === 'workspace' || activeCenterView === 'application';
  const isLeftPanelCollapsed = compactDisplay ? compactLeft : leftCollapsed;
  const isRightPanelCollapsed = compactDisplay ? compactRight : rightCollapsed;
  const setIsLeftPanelCollapsed = compactDisplay ? setCompactLeft : setLeftCollapsed;
  const setIsRightPanelCollapsed = compactDisplay ? setCompactRight : setRightCollapsed;

  useEffect(() => {
    function handleFindShortcut(event: KeyboardEvent) {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'f'
      ) {
        event.preventDefault();
        setIsLeftPanelCollapsed(false);
        setCatalogSearchFocusToken((value) => value + 1);
      }
    }
    window.addEventListener('keydown', handleFindShortcut);
    return () => window.removeEventListener('keydown', handleFindShortcut);
  }, [setIsLeftPanelCollapsed]);
  const extensionGraph = useCallback((session?: SessionRecord | null, targetsKnown?: boolean) => ({
        session,
        nodes: nodes.filter(node => (node.executionMode ?? 'active') === 'active').map(node => ({
          id: node.instanceId, type: node.blockTypeId, stream: node.stream,
          expressions: Object.keys(node.parameters).filter(name => node.parameters[name].bindingKind === 'expression'),
          parameters: blockDetailsByType.get(node.blockTypeId)?.parameters ?? [],
          values: buildResolvedParameterValues(
            buildEffectiveParameterValues(node.parameters, blockDetailsByType.get(node.blockTypeId)),
            resolvedGraphForRuntime.parametersByNodeId[node.instanceId]),
        })),
        variables: studioVariables.map(({ id, name }) => {
          const resolved = resolvedGraphForRuntime.variablesByName[name];
          return { id, name, value: resolved?.value,
            writable: resolved?.state === 'literal' && (session?.state !== 'running' || Boolean(targetsKnown)) };
        }),
      }), [nodes, blockDetailsByType, resolvedGraphForRuntime, studioVariables]);
  const variableLink = useRef<ReturnType<typeof variableReadback>>();
  useEffect(() => {
    if (!activeTabId || !activeExecution) return;
    const link = variableReadback({ tabId: activeTabId, execution: activeExecution });
    variableLink.current = link;
    return () => {
      link?.close();
      variableLink.current = undefined;
    };
  }, [activeExecution, activeTabId]);
  useEffect(() => {
    const link = variableLink.current;
    if (link) link.send(extensionGraph(activeRuntimeContext?.session, variableTargetsKnown).variables);
  }, [extensionGraph, activeExecution, activeRuntimeContext?.session, variableTargetsKnown]);
  const selectedNodeId = useEditorStore(state => state.selectedNodeId);
  const [editor, setEditor] = useState<BlockEditor>();
  const floating = useInstrumentWindows<BlockEditor & { execution?: string }>(row =>
    keepEditor(row, activeTabId, nodes, activeExecution));
  useEffect(() => {
    if (activeExecution) for (const row of floating.active) row.target.execution ??= activeExecution;
  }, [activeExecution, floating.active]);
  const editorNode = nodes.find(node => node[editorNodeIdentity] === editor?.identity && node.instanceId === editor?.panel.nodeId);
  useEffect(() => {
    if (editor && (!editorNode || editor.tab !== activeTabId)) setEditor(undefined);
  }, [activeTabId, editor, editorNode]);
  function persistPanel(panel: StudioDataPanelSpec) {
    const board = workspaces?.boards.find(b => b.id === workspaces.active);
    const matches = studioPanels.filter(p => p.kind !== 'control' && p.bindings &&
      p.nodeId === panel.nodeId && p.visualizationId === panel.visualizationId);
    const existing = matches.find(p => board ? board.placements.some(row => row.panelId === p.id && !row.hidden)
      : p.visible) ?? matches[0];
    if (!existing) setStudioPanels([...studioPanels, panel]);
    else if (board && workspaces) {
      if (!board.placements.some(row => row.panelId === existing.id && !row.hidden)) {
        useEditorStore.setState({ workspaces: { ...workspaces, boards: workspaces.boards.map(row =>
          row === board ? place(row, existing.id) : row) } });
      }
    } else if (!existing.visible) {
      setStudioPanels(studioPanels.map(p => p === existing ? { ...p, visible: true } : p));
    }
    setActiveCenterView('workspace');
  }

  // Attach local capabilities only at the renderer boundary. Display launch
  // snapshots must stay serializable and never receive editor authority.
  const canDraft = !activeRuntimeContext?.busy && !activeRuntimeContext?.disconnected &&
    (!activeRuntimeContext?.sessionId || activeRuntimeContext.session?.state === 'stopped');
  function graphDraft(tab: string): NonNullable<BindingGraph['draft']> {
    const lookup = (id: string) => useEditorStore.getState().nodes.find(node => node.instanceId === id);
    const editable = (id: string) => {
      const ctx = useRuntimeSessionStore.getState().contextsByTabId[tab];
      const target = lookup(id);
      const original = nodes.find(node => node.instanceId === id);
      return useGraphTabsStore.getState().activeTabId === tab && !ctx?.disconnected && !ctx?.busy &&
        (!ctx?.sessionId || ctx.session?.state === 'stopped') &&
        Boolean(original?.[editorNodeIdentity] && target?.[editorNodeIdentity] === original[editorNodeIdentity]);
    };
    return {
      current: node => editable(node.id),
      read(node, name) {
        const meta = node.parameters.find(field => field.name === name);
        const parameter = lookup(node.id)?.parameters[name];
        if (parameter?.bindingKind === 'expression') {
          const resolved = resolvedGraph.parametersByNodeId[node.id]?.[name];
          return resolved?.state === 'resolved' ? resolved.value : undefined;
        }
        const raw = parameter?.value ?? meta?.defaultValue;
        if (raw === undefined) return;
        if (meta?.valueKind === 'enum') return raw;
        if (/bool/i.test(meta?.valueType ?? '')) return /^(true|false|1|0)$/i.test(raw) ? /^(true|1)$/i.test(raw) : undefined;
        if (/float|double/i.test(meta?.valueType ?? '')) return raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
        return raw;
      },
      apply(node, patch) {
        if (!editable(node.id)) throw Error('The graph is no longer editable.');
        const values = { ...patch } as RuntimeSettingsObject;
        validatePatch(node.parameters, values, 'draft');
        const bindings = Object.entries(values).map(([name, value]) => {
          if (lookup(node.id)?.parameters[name]?.bindingKind === 'expression') throw Error('Edit the expression in Properties.');
          if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') {
            throw Error('Use Properties for collection settings.');
          }
          return [name, { kind: 'literal', value }];
        });
        useEditorStore.getState().updateNodeParameterBindings(node.id, Object.fromEntries(bindings));
      },
    };
  }

  function customEditor(editor?: BlockEditor, close?: () => void) {
    const editorNode = nodes.find(node => node[editorNodeIdentity] === editor?.identity && node.instanceId === editor?.panel.nodeId);
    if (!editor || !editorNode || editor.tab !== activeTabId) return null;
    const graph: BindingGraph = extensionGraph(activeExecution ? activeRuntimeContext?.session : undefined, variableTargetsKnown);
    if (canDraft) graph.draft = graphDraft(editor.tab);
    const entry = { panel: editor.panel, graph };
    const plan = planPanel(entry, new Set());
    const host = <PanelHost plan={plan} entry={entry} executionState={runtimeView?.executionState}
      onUpdateVariableValue={updateVariableValueByName} />;
    if (close) return <section aria-label="Floating block editor" className="h-full p-1">{host}</section>;
    return <section aria-label="Custom block editor" className="absolute right-4 top-4 z-30 flex flex-col gap-2 rounded-lg border border-slate-600 bg-panel p-2 shadow-xl"
      style={{ width: 'min(560px, 95%)', height: 'min(670px, 94%)', resize: 'both', overflow: 'auto', maxWidth: '98%', maxHeight: '98%' }}>
      <header className="flex items-center justify-between gap-2 text-sm">
        <span>{editorNode.instanceId} · {activeExecution ? 'Live settings' : graph.draft ? 'Graph settings' : 'Unavailable'}</span>
        <button type="button" className="ml-auto rounded border px-3 py-1" onClick={() => {
          if (floating.open(editor.panel.id, editor.panel.title ?? editor.panel.nodeId, { ...editor, execution: activeExecution })) setEditor(undefined);
          else setLastError('Allow popups to open an editor window.');
        }}>Float editor</button>
        <button type="button" className="rounded border px-3 py-1" onClick={() => {
          persistPanel({ ...editor.panel, id: allocateWorkspaceId('panel', studioPanels) });
          setEditor(undefined);
        }} title="Reuse the saved editor and its connections when available">Add to current tab</button>
        <button type="button" onClick={() => setEditor(undefined)} className="rounded border px-3 py-1">Close editor</button>
      </header>
      <div className="min-h-0 flex-1">
        {host}
      </div>
    </section>;
  }
  const authoring = <ExtensionAuthoring
    key={activeTabId + ':' + activeTab?.document.internalDocumentId}
    graph={extensionGraph(activeRuntimeContext?.session, variableTargetsKnown)}
    selectedId={selectedNodeId}
    onSave={({ definition, nodeId }, bindings) => {
      const panel = editorPanel(studioPanels, definition, nodeId, bindings);
      if (activeTabId) {
        const identity = nodes.find(node => node.instanceId === nodeId)?.[editorNodeIdentity];
        if (identity) setEditor({ tab: activeTabId, identity, panel });
      }
    }}
  />;

  const buildWorkspacePanelEntriesForRuntime = useCallback(
    (runtime: {
      sessionId: string | null;
      session: SessionRecord | null;
      executionState: NonNullable<typeof runtimeView>['executionState'];
      variableTargetsKnown: boolean;
      submittedNodeIdentities: ReadonlyMap<string, symbol> | null;
      graphDriftState: NonNullable<typeof runtimeView>['graphDriftState'];
    } | null): WorkspacePanelViewModel[] => {
      const nodeById = new Map(nodes.map((node) => [node.instanceId, node]));
      const graph = extensionGraph(runtime?.session, runtime?.variableTargetsKnown);
      const nodePanelTitlesById = buildDisambiguatedPanelTitles(
        nodes.map((node) => ({
          instanceId: node.instanceId,
          blockTypeId: node.blockTypeId,
          displayName: node.displayName,
        })),
      );
      return studioPanels.filter(panel =>
        panel.kind === 'control' || (nodeById.get(panel.nodeId)?.executionMode ?? 'active') === 'active',
      ).map((panel) => {
        if (panel.kind !== 'control' && panel.bindings) return { panel, graph };
        if (!panel.nodeId) {
          if (panel.kind === 'control') {
            return {
              panel,
              controlWidgets: resolveControlPanelWidgetBindings({
                panel,
                nodeById,
                blockDetailsByType,
                resolvedGraph: resolvedGraphForRuntime,
                runtime,
              }),
            };
          }
          return { panel };
        }

        const sourceNode = nodeById.get(panel.nodeId);
        if (!sourceNode) {
          if (panel.kind === 'control') {
            return {
              panel,
              controlWidgets: resolveControlPanelWidgetBindings({
                panel,
                nodeById,
                blockDetailsByType,
                resolvedGraph: resolvedGraphForRuntime,
                runtime,
              }),
            };
          }
          return { panel };
        }

        const effectiveParameterValues = buildEffectiveParameterValues(
          sourceNode.parameters,
          blockDetailsByType.get(sourceNode.blockTypeId),
        );
        const resolvedParameterValues = buildResolvedParameterValues(
          effectiveParameterValues,
          resolvedGraphForRuntime.parametersByNodeId[sourceNode.instanceId],
        );
        const bindingView = resolveCurrentSessionStudioBindingView({
          blockTypeId: sourceNode.blockTypeId,
          nodeInstanceId: sourceNode.instanceId,
          parameterValues: resolvedParameterValues,
          stream: sourceNode.stream,
          session: runtime?.session,
        });

        const controlWidgets =
          panel.kind === 'control'
            ? resolveControlPanelWidgetBindings({
                panel,
                nodeById,
                blockDetailsByType,
                resolvedGraph: resolvedGraphForRuntime,
                runtime,
              })
            : undefined;

        return {
          panel,
          studioPlotPalettes: effectiveStudioPlotPalettes,
          nodePanelTitle: nodePanelTitlesById.get(sourceNode.instanceId),
          nodeDisplayName: sourceNode.displayName,
          nodeBlockTypeId: sourceNode.blockTypeId,
          producerStream: sourceNode.stream,
          bindingParameters: resolvedParameterValues,
          source: streamSource(runtime?.session, sourceNode.instanceId, bindingView),
          expressionFields: graph.nodes.find(node => node.id === sourceNode.instanceId)?.expressions,
          nodeParameters: effectiveParameterValues,
          submittedPlot: ['series', 'series2d', 'histogram', 'waterfall'].includes(panel.kind) &&
            Boolean(sourceNode[editorNodeIdentity]) &&
            runtime?.submittedNodeIdentities?.get(sourceNode.instanceId) === sourceNode[editorNodeIdentity],
          controlWidgets,
          bindingStatus: bindingView.status,
          bindingTransport: bindingView.transport,
          bindingEndpoint: bindingView.endpoint,
          bindingShowEndpointInUi: !isDescriptorBasedBindingFamily(sourceNode.blockTypeId),
          bindingUpdateMs: bindingView.updateMs,
          bindingSampleRate: bindingView.sampleRate,
          bindingChannels: bindingView.channels,
          bindingBufferMs: bindingView.bufferMs,
          bindingSessionId: runtime?.sessionId ?? undefined,
          bindingReason: bindingView.reason,
        };
      });
    },
    [blockDetailsByType, effectiveStudioPlotPalettes, studioPanels, nodes, resolvedGraphForRuntime, extensionGraph],
  );
  // Launch snapshots carry authored parameters only. Each window reads its own
  // confirmed display values for the currently running execution.
  const workspace = useMemo(() => ({
    session: executionId ? activeRuntimeContext?.session : null,
    entries: buildWorkspacePanelEntriesForRuntime(activeRuntimeContext && runtimeView ? {
      sessionId: activeRuntimeContext.sessionId,
      session: activeExecution ? activeRuntimeContext.session : null,
      executionState: runtimeView.executionState,
      graphDriftState: runtimeView.graphDriftState,
      variableTargetsKnown,
      submittedNodeIdentities: activeRuntimeContext.submittedNodeIdentities,
    } : null),
  }), [activeExecution, activeRuntimeContext, buildWorkspacePanelEntriesForRuntime, executionId, runtimeView, variableTargetsKnown]);
  const workspacePanelEntries = useRuntimePlotSettings(
    workspace.entries, workspace.session, applicationMode === 'new_tab' || applicationMode === 'popout',
  );

  const activeAudioSessionKeys = useMemo(() => {
    if (!activeRuntimeContext?.sessionId || runtimeView?.executionState !== 'running') {
      return [];
    }
    return workspacePanelEntries
      .filter(
        (entry) =>
          entry.panel.kind === 'audio' &&
          entry.panel.nodeId &&
          entry.bindingStatus === 'configured' &&
          entry.bindingTransport === 'websocket' &&
          entry.bindingEndpoint,
      )
      .map((entry) => `${entry.source?.execution ?? activeRuntimeContext.sessionId}:${entry.panel.nodeId}`);
  }, [activeRuntimeContext?.sessionId, runtimeView?.executionState, workspacePanelEntries]);

  useEffect(() => {
    useAudioSessionStore.getState().cleanupMissingSessions(new Set(activeAudioSessionKeys));
  }, [activeAudioSessionKeys]);

  const runtimeSessionId = activeRuntimeContext?.sessionId;
  const submittedNodeIdentities = activeRuntimeContext?.submittedNodeIdentities;
  const edit = activeTabId ? runtimeVariableOverridesByTabId[activeTabId]?.edit : undefined;
  const expressionTarget = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    expressionTarget.current = variableTargetsKnown ? Symbol() : null;
    return () => { expressionTarget.current = null; };
  }, [activeTabId, executionId, runtimeSessionId, submittedNodeIdentities, variableTargetsKnown]);

  useLayoutEffect(() => {
    const target = expressionTarget.current;
    if (!activeExecution || !activeTabId || !executionId || !runtimeSessionId || !submittedNodeIdentities || !target) return;

    let active = true;
    void propagateRuntimeSettings({
      channelKey: activeExecution,
      history: expressionHistory,
      target,
      edit,
      isCurrent: () => {
        const context = useRuntimeSessionStore.getState().contextsByTabId[activeTabId];
        return expressionTarget.current === target && context?.sessionId === runtimeSessionId &&
          settingsExecutionId(context) === executionId && context.submittedNodeIdentities === submittedNodeIdentities;
      },
      verifyExecution: async () => {
        const session = await getSession(runtimeSessionId);
        return executionKey(session) === activeExecution && session.executionId === executionId && session.state === 'running';
      },
      sessionId: runtimeSessionId,
      executionId,
      submittedNodeIdentities,
      submittedParametersByNodeId: resolvedGraph.parametersByNodeId,
      nodes,
      blockDetailsByType,
      parametersByNodeId: resolvedGraphForRuntime.parametersByNodeId,
      onAccepted: (nodeId) => queryClient.invalidateQueries({
        queryKey: ['runtime-block-settings', runtimeSessionId, nodeId, executionId],
      }),
    }).then((skipped) => {
      if (active && skipped.length) setLastStatusMessage(`Skipped live changes to ${skipped.join(' ')}`);
    }).catch((error: unknown) => {
      if (active) setLastError(error instanceof Error ? error.message : 'Could not update runtime settings.');
    });
    return () => { active = false; };
  }, [
    queryClient,
    activeExecution,
    activeTabId,
    edit,
    variableTargetsKnown,
    setLastError,
    setLastStatusMessage,
    blockDetailsByType,
    executionId,
    expressionHistory,
    nodes,
    resolvedGraph.parametersByNodeId,
    resolvedGraphForRuntime.parametersByNodeId,
    runtimeSessionId,
    submittedNodeIdentities,
  ]);

  const renderedWorkspacePanelEntries = useMemo(
    () =>
      workspacePanelEntries.filter(
        (entry) => shouldShowPanelInRenderedLayout(entry.panel),
      ),
    [workspacePanelEntries],
  );
  const workspaceLayout = useMemo(
    () => buildEffectiveRenderedStudioLayout(studioLayout, renderedWorkspacePanelEntries.map((entry) => entry.panel)),
    [renderedWorkspacePanelEntries, studioLayout],
  );

  const activePlotStyleEditorEntry = useMemo(
    () =>
      plotStyleEditorPanelId
        ? workspacePanelEntries.find((entry) => entry.panel.id === plotStyleEditorPanelId) ?? null
        : null,
    [plotStyleEditorPanelId, workspacePanelEntries],
  );

  const saveEnabled = activeTab
    ? (activeTab.document.isDirty || activeTab.document.isUntitled || !activeTab.document.hasWritableBacking)
    : false;
  const busy = isOpening || isSaving || isSaveAsInProgress;
  const anyTabDirty = tabs.some((tab) => tab.document.isDirty);
  const fallbackDocument = useMemo(() => createUntitledDocumentIdentity(capabilities), [capabilities]);
  const activeDocument = activeTab?.document ?? fallbackDocument;

  const capabilityDiagnostics = useMemo(
    () => buildDocumentCapabilityDiagnostics(capabilities, activeDocument),
    [activeDocument, capabilities],
  );
  const capabilityIndicatorText = useMemo(
    () => buildCapabilityIndicatorText(capabilities, activeDocument),
    [activeDocument, capabilities],
  );
  const openTooltip = useMemo(() => buildOpenTooltip(capabilities), [capabilities]);
  const saveTooltip = useMemo(
    () => buildSaveTooltip(capabilities, activeDocument),
    [activeDocument, capabilities],
  );
  const saveAsTooltip = useMemo(() => buildSaveAsTooltip(capabilities), [capabilities]);
  const fileStatus = !documentError && !runError ? documentStatusMessage || undefined : undefined;
  const transportDiagnosticsTitle = [
    `Backend mode: ${config.backendMode}`,
    `Backend URL: ${config.controlPlaneBaseUrl}`,
    `Current-session routes: app-api (/api/*) via ${typeof window !== 'undefined' ? window.location.origin : 'app origin'}`,
    'Legacy authored absolute endpoints: direct compatibility fallback only',
  ].join('\n');

  useEffect(() => {
    if (!initializedTabs) {
      initializeFromSnapshot(currentSnapshot);
    }
  }, [currentSnapshot, initializeFromSnapshot, initializedTabs]);

  useEffect(() => {
    tabs.forEach((tab) => {
      ensureTabContext(tab.id);
    });
  }, [ensureTabContext, tabs]);

  useEffect(() => {
    if (activeTabId) {
      setRuntimeActiveTab(activeTabId);
    }
  }, [activeTabId, setRuntimeActiveTab]);

  useEffect(() => {
    if (!activeTabId || !activeTab) {
      return;
    }
    const pendingEditorLoad = pendingEditorLoadRef.current;
    if (pendingEditorLoad?.tabId === activeTabId) {
      if (serializedSnapshot.contentHash === pendingEditorLoad.contentHash) {
        pendingEditorLoadRef.current = null;
      }
      return;
    }
    if (editorBoundTabIdRef.current !== activeTabId) {
      return;
    }

    if (activeTabSerializedSnapshot?.contentHash === serializedSnapshot.contentHash) {
      return;
    }

    const persistedHash = activeTab.document.lastPersistedContentHash;
    const nextDirty = persistedHash ? serializedSnapshot.contentHash !== persistedHash : false;
    updateTabSnapshot(activeTabId, currentSnapshot, { dirty: nextDirty });
  }, [
    activeTab,
    activeTabId,
    activeTabSerializedSnapshot?.contentHash,
    currentSnapshot,
    serializedSnapshot.contentHash,
    updateTabSnapshot,
  ]);

  useEffect(() => {
    if (!activeTabId || !activeTab) {
      return;
    }
    if (editorBoundTabIdRef.current === activeTabId) {
      return;
    }

    replaceEditorFromTabSnapshot(activeTabId, activeTab.snapshot);
  }, [
    activeTab,
    activeTabId,
    replaceEditorFromTabSnapshot,
  ]);

  useEffect(() => {
    if (standalone) {
      window.document.title = applicationTitle;
      return;
    }
    const titleName = activeTab?.document.displayName ?? STUDIO_UNTITLED_NAME;
    window.document.title = activeTab?.document.isDirty ? `• ${titleName} - gr4-studio` : `${titleName} - gr4-studio`;
  }, [activeTab, applicationTitle, standalone]);

  useEffect(() => registerBeforeUnloadUnsavedChangesGuard(!standalone && anyTabDirty), [anyTabDirty, standalone]);

  useEffect(() => {
    if (standalone) return;
    const checkpoint = () => {
      const tabId = useGraphTabsStore.getState().activeTabId;
      // A tab switch may still be loading into the editor. Never back up the
      // previous tab's canvas into the newly selected tab.
      const captureEditor = tabId && editorBoundTabIdRef.current === tabId && !pendingEditorLoadRef.current;
      flushWorkspaceRecovery(captureEditor ? { tabId, snapshot: useEditorStore.getState().getGraphSnapshot() } : undefined);
    };
    window.addEventListener('beforeunload', checkpoint);
    window.addEventListener('pagehide', checkpoint);
    const onVisibilityChange = () => { if (document.visibilityState === 'hidden') checkpoint(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', checkpoint);
      window.removeEventListener('pagehide', checkpoint);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [standalone]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    console.info('[gr4-studio:file-workflow]', JSON.stringify({
      fileSystemAccessSupported: capabilityDiagnostics.fileSystemAccessSupported,
      inPlaceSaveSupported: capabilityDiagnostics.inPlaceSaveSupported,
      savePickerSupported: capabilityDiagnostics.savePickerSupported,
      currentDocumentHasWritableBacking: capabilityDiagnostics.currentDocumentHasWritableBacking,
      activePath: window.gr4StudioShell?.capabilities?.nativeFiles ? 'native-files' : capabilityDiagnostics.fileSystemAccessSupported ? 'file-system-access' : 'upload-download-fallback',
      tabs: tabs.length,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Electron owns its accelerators. Registering them here too can execute twice.
    if (desktopMenus) return;
    const onKeyDown = (event: KeyboardEvent) => {
      handleDocumentShortcutKeydown(event, {
        onSave: () => executeStudioCommand('save'),
        onSaveAs: () => executeStudioCommand('saveAs'),
        onOpen: () => executeStudioCommand('open'),
        onNew: () => executeStudioCommand('new'),
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktopMenus]);

  const setActiveCenterView = (view: CenterViewMode) => {
    if (!activeTabId) {
      return;
    }

    setCenterViewByTabId((current) => ({
      ...current,
      [activeTabId]: view,
    }));
  };

  const deleteSessionAndShowGraph = async (tabId: string) => {
    await deleteSessionForTab(tabId);

    const context = useRuntimeSessionStore.getState().contextsByTabId[tabId];
    if (context && !context.sessionId) {
      setCenterViewByTabId((current) => ({ ...current, [tabId]: 'graph' }));
    }
  };

  useEffect(() => {
    if (applicationMode === 'in_app' || activeCenterView !== 'application') {
      return;
    }
    setActiveCenterView('graph');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCenterView, applicationMode]);

  const downgradeTabWritableBacking = (tabId: string, sourceKind: SourceKind = 'imported_file') => {
    patchTabDocument(tabId, (current) => ({
      ...current,
      sourceKind,
      fileHandle: null,
      hasWritableBacking: false,
    }));
  };

  const withUpdatedSnapshotName = (snapshot: EditorSnapshot, name: string): EditorSnapshot => ({
    ...snapshot,
    metadata: {
      ...snapshot.metadata,
      name,
    },
  });

  const rememberDocument = async (document: Parameters<typeof recentDocuments.remember>[0], replaceId?: string) => {
    try {
      await recentDocuments.remember(document, replaceId);
      return recentDocuments.warning;
    } catch {
      return 'The file opened or saved successfully, but recent history could not be updated.';
    }
  };

  const saveTab = async (tabId: string, mode: 'save' | 'saveAs'): Promise<PersistenceResult> => {
    const tab = useGraphTabsStore.getState().tabs.find((entry) => entry.id === tabId);
    if (!tab) {
      return {
        kind: 'unsupported',
        message: 'No active tab to save.',
      };
    }

    if (mode === 'save') {
      setSaving(true);
    } else {
      setSaveAsInProgress(true);
    }
    setLastError(null);
    setLastStatusMessage(null);

    try {
      const result = mode === 'save'
        ? await persistenceService.saveCurrentDocument(tab.document, tab.snapshot, capabilities)
        : await persistenceService.saveCurrentDocumentAs(tab.document, tab.snapshot, capabilities);

      if (result.kind === 'success') {
        const nextSnapshot = withUpdatedSnapshotName(tab.snapshot, result.value.documentIdentity.displayName);
        setTabDocument(tabId, result.value.documentIdentity);
        updateTabSnapshot(tabId, nextSnapshot, { dirty: false });
        if (activeTabId === tabId) {
          replaceGraph(nextSnapshot);
        }
        const historyWarning = result.value.documentIdentity.lastPersistenceMethod !== 'save_in_place'
          ? await rememberDocument(result.value.documentIdentity) : null;
        setLastStatusMessage(historyWarning ?? buildSaveSuccessMessage(result.value.documentIdentity));
      } else if (result.kind !== 'canceled') {
        if (result.reason === 'permission_revoked') {
          downgradeTabWritableBacking(tabId, tab.document.sourceKind === 'file_handle' ? 'imported_file' : tab.document.sourceKind);
        }
        setLastError(result.message);
      }

      return result;
    } finally {
      if (mode === 'save') {
        setSaving(false);
      } else {
        setSaveAsInProgress(false);
      }
    }
  };

  const handleSaveCurrentDocument = async (): Promise<PersistenceResult> => {
    if (!activeTabId) {
      return {
        kind: 'unsupported',
        message: 'No active tab to save.',
      };
    }
    return saveTab(activeTabId, 'save');
  };

  const handleSaveAsCurrentDocument = async (): Promise<PersistenceResult> => {
    if (!activeTabId) {
      return {
        kind: 'unsupported',
        message: 'No active tab to save.',
      };
    }
    return saveTab(activeTabId, 'saveAs');
  };

  const handleRenameCurrentDocument = () => {
    if (!activeTabId || !activeTab) {
      return;
    }

    setRenameDocument({ tabId: activeTabId, name: activeTab.document.displayName });
  };

  const applyRename = () => {
    const trimmed = renameDocument?.name.trim();
    if (!renameDocument || !trimmed) return;
    const tab = tabs.find((entry) => entry.id === renameDocument.tabId);
    if (!tab) return;
    renameTabDocument(tab.id, trimmed);
    const nextSnapshot = withUpdatedSnapshotName(tab.snapshot, trimmed);
    updateTabSnapshot(tab.id, nextSnapshot, { dirty: true });
    if (activeTabId === tab.id) replaceEditorFromTabSnapshot(tab.id, nextSnapshot);
    setRenameDocument(null);
  };

  const handleCreateTab = () => {
    const tab = createTab();

    ensureTabContext(tab.id);
    setRuntimeActiveTab(tab.id);
    replaceEditorFromTabSnapshot(tab.id, tab.snapshot);
    setLastStatusMessage(`New tab: ${tab.document.displayName}`);
  };

  const handleOpenCommand = async (recent?: RecentDocument, locate = false): Promise<boolean> => {
    setOpening(true);
    setLastError(null);
    setLastStatusMessage(null);

    try {
      const result = await persistenceService.openDocument(capabilities, activeDocument, locate ? undefined : recent);
      if (result.kind !== 'success') {
        if (result.kind !== 'canceled') {
          setLastError(result.message);
        }
        return false;
      }

      const previousActiveTabId = activeTabId;
      const shouldClosePreviousPristineUntitled =
        previousActiveTabId !== null && activeTab !== null && isPristineUntitledTab(activeTab);

      const newTab = createTab({
        snapshot: result.value.replacement,
        document: result.value.documentIdentity,
      });
      ensureTabContext(newTab.id);
      setRuntimeActiveTab(newTab.id);
      replaceEditorFromTabSnapshot(newTab.id, newTab.snapshot);

      if (shouldClosePreviousPristineUntitled && previousActiveTabId) {
        closeTab(previousActiveTabId);
        removeTabContext(previousActiveTabId);
      }
      if (result.value.upgraded) {
        setLastStatusMessage('Upgraded to version 2. Save the new copy to keep it. The original file is unchanged.');
      } else {
        const historyWarning = await rememberDocument(result.value.documentIdentity, recent?.id);
        setLastStatusMessage(historyWarning ?? buildOpenSuccessMessage(result.value.documentIdentity));
      }
      return true;
    } finally {
      setOpening(false);
    }
  };

  const performCloseTab = (tabId: string) => {
    const result = closeTab(tabId);
    removeTabContext(tabId);

    if (result.nextActiveTabId) {
      const nextTab = useGraphTabsStore.getState().tabs.find((tab) => tab.id === result.nextActiveTabId);
      if (nextTab) {
        setRuntimeActiveTab(nextTab.id);
        replaceEditorFromTabSnapshot(nextTab.id, nextTab.snapshot);
      }
    }

    if (!result.nextActiveTabId && editorBoundTabIdRef.current === tabId) {
      editorBoundTabIdRef.current = null;
      setEditingBlockId(null);
    }
  };

  const handleCloseTab = (tabId: string) => {
    const tab = tabs.find((entry) => entry.id === tabId);
    if (!tab) {
      return;
    }

    if (tab.document.isDirty) {
      setPendingDestructiveAction({ type: 'close-tab', tabId });
      return;
    }

    performCloseTab(tabId);
  };

  const onUnsavedDialogSave = async () => {
    if (!pendingDestructiveAction) {
      return;
    }

    const saveResult = await saveTab(pendingDestructiveAction.tabId, 'save');
    if (saveResult.kind !== 'success') {
      setPendingDestructiveAction(null);
      return;
    }

    const targetTabId = pendingDestructiveAction.tabId;
    setPendingDestructiveAction(null);
    performCloseTab(targetTabId);
  };

  const launchDisplayApplication = (params: {
    mode: LaunchableApplicationMode;
    tabId: string;
    session: SessionRecord;
    panelEntries: WorkspacePanelViewModel[];
  }) => {
    const displayLayout = buildEffectiveRenderedStudioLayout(
      studioLayout,
      params.panelEntries.map((entry) => entry.panel),
    );
    const context = useRuntimeSessionStore.getState().contextsByTabId[params.tabId];
    const submitted = Object.fromEntries(nodes.filter(node => node[editorNodeIdentity] &&
      context?.sessionId === params.session.id && context.submittedNodeIdentities?.get(node.instanceId) === node[editorNodeIdentity])
      .map(node => [node.instanceId, node.blockTypeId]));
    const snapshot = writeDisplayApplicationLaunchSnapshot({
      sessionKey: sessionKey(params.session), submitted,
      launchExecution: params.session.executionId && context?.session && !context.busy &&
        executionKey(context.session) === executionKey(params.session) && context.submittedNodeIdentities
        ? executionKey(params.session) : undefined,
      sourceTabId: params.tabId,
      sessionId: params.session.id,
      title: applicationTitle,
      mode: params.mode,
      executionState: 'running',
      panelEntries: params.panelEntries,
      layout: displayLayout,
      workspaces,
    });
    const url = buildDisplayApplicationUrl(snapshot.launchId);
    const target = params.mode === 'new_tab' ? '_blank' : `gr4-studio-app-${snapshot.launchId}`;
    const features =
      params.mode === 'popout'
        ? 'popup=yes,width=1280,height=820'
        : undefined;
    const reservedWindow = displayLaunchWindowRef.current && !displayLaunchWindowRef.current.closed
      ? displayLaunchWindowRef.current
      : null;
    if (window.gr4StudioShell?.openDisplayApplication) {
      void window.gr4StudioShell.openDisplayApplication({
        launchId: snapshot.launchId,
        mode: params.mode,
        title: applicationTitle,
        snapshot,
      }).then((openResult) => {
        if (!openResult.ok) {
          clearDisplayLaunch(snapshot.launchId);
          setLastError(`Could not open display application: ${openResult.error}`);
        }
      });
    } else {
      // With noopener window.open returns null even on success. Detach
      // the blank window before navigating it to the same-origin display.
      const opened = reservedWindow ?? window.open('', target, features);
      if (opened) {
        opened.opener = null;
        opened.location.href = url;
        opened.focus();
      } else {
        clearDisplayLaunch(snapshot.launchId);
        setLastError('Browser blocked the display application window.');
      }
    }
    displayLaunchWindowRef.current = null;
  };

  const openActiveDisplayApplication = () => {
    if (
      !activeTabId ||
      !activeRuntimeContext?.session ||
      runtimeView?.executionState !== 'running' ||
      (applicationMode !== 'new_tab' && applicationMode !== 'popout')
    ) {
      return;
    }

    launchDisplayApplication({
      tabId: activeTabId,
      mode: applicationMode,
      session: activeRuntimeContext.session,
      panelEntries: workspace.entries.filter(entry => shouldShowPanelInRenderedLayout(entry.panel)),
    });
  };

  const runActiveTab = async () => {
    if (!activeTabId || !activeTab) {
      return;
    }

    const launchMode = applicationMode;
    const nativeDisplayWindow =
      (launchMode === 'new_tab' || launchMode === 'popout') && Boolean(window.gr4StudioShell?.openDisplayApplication);
    if ((launchMode === 'new_tab' || launchMode === 'popout') && !nativeDisplayWindow) {
      const target = launchMode === 'new_tab' ? '_blank' : `gr4-studio-app-${activeTabId}`;
      const features = launchMode === 'popout' ? 'popup=yes,width=1280,height=820' : undefined;
      displayLaunchWindowRef.current = window.open('', target, features);
    } else {
      displayLaunchWindowRef.current = null;
    }

    const persistedHash = activeTab.document.lastPersistedContentHash;
    const nextDirty = persistedHash ? serializedSnapshot.contentHash !== persistedHash : activeTab.document.isDirty;
    updateTabSnapshot(activeTabId, currentSnapshot, { dirty: nextDirty });

    const shouldSaveBeforeRun = nextDirty || activeTab.document.isUntitled || !activeTab.document.hasWritableBacking;
    if (shouldSaveBeforeRun) {
      const saveResult = await saveTab(activeTabId, 'save');
      if (saveResult.kind !== 'success') {
        displayLaunchWindowRef.current?.close();
        displayLaunchWindowRef.current = null;
        return;
      }
    }

    const latestTab = useGraphTabsStore.getState().tabs.find((tab) => tab.id === activeTabId);
    const submissionSnapshot = latestTab?.snapshot ?? currentSnapshot;
    const document = graphDocumentFromEditor(submissionSnapshot);
    const result = await runTab(activeTabId, document, { blockDetailsByType, editorNodes: submissionSnapshot.nodes });
    if (!result.ok) {
      displayLaunchWindowRef.current?.close();
      displayLaunchWindowRef.current = null;
      return;
    }

    if (result.session.state !== 'running') {
      displayLaunchWindowRef.current?.close();
      displayLaunchWindowRef.current = null;
      return;
    }
    if (launchMode === 'in_app' || launchMode === 'external') {
      setActiveCenterView('application');
      return;
    }

    // Saving before Run can give the captured graph a new document name.
    const displayContent = currentSnapshot.metadata.name === submissionSnapshot.metadata.name
      ? currentSubmissionContent
      : getSubmissionContent(withUpdatedSnapshotName(currentSnapshot, submissionSnapshot.metadata.name), blockDetailsByType);
    const linked = useRuntimeSessionStore.getState().contextsByTabId[activeTabId];
    const sameSession = linked?.sessionId === result.sessionId;
    launchDisplayApplication({
      tabId: activeTabId,
      mode: launchMode,
      session: result.session,
      panelEntries: buildWorkspacePanelEntriesForRuntime({
        sessionId: result.sessionId,
        session: result.session,
        executionState: 'running',
        graphDriftState: sameSession ? getTabRuntimeView(activeTabId, displayContent, schedulerId, nodes).graphDriftState : 'out-of-sync',
        submittedNodeIdentities: sameSession ? linked.submittedNodeIdentities : null,
        variableTargetsKnown: Boolean(sameSession && displayContent && linked.submittedNodeIdentities),
      }).filter((entry) => shouldShowPanelInRenderedLayout(entry.panel)),
    });
  };

  const renameControlPanel = (panelId: string, title: string) => {
    setStudioPanels(renameControlPanelTitle(studioPanels, panelId, title));
  };

  const updateControlPanelLayout = (panelId: string, layout: StudioLayoutSpec) => {
    setStudioPanels(updateControlPanelWidgetLayout(studioPanels, panelId, layout));
  };

  const updateControlWidgetLabelInWorkspace = (panelId: string, widgetId: string, label: string) => {
    setStudioPanels(updateControlWidgetLabel(studioPanels, panelId, widgetId, label));
  };

  const updateControlWidgetInputKindInWorkspace = (
    panelId: string,
    widgetId: string,
    inputKind: 'text' | 'number' | 'slider' | 'boolean' | 'enum',
  ) => {
    setStudioPanels(updateControlWidgetInputKind(studioPanels, panelId, widgetId, inputKind));
  };
  const updateControlWidgetSliderConfigInWorkspace = (
    panelId: string,
    widgetId: string,
    slider: StudioControlWidgetSliderConfig,
  ) => {
    setStudioPanels(updateControlWidgetSliderConfig(studioPanels, panelId, widgetId, slider));
  };

  const moveControlWidgetInWorkspace = (panelId: string, widgetId: string, direction: 'up' | 'down') => {
    setStudioPanels(moveControlWidgetInPanel(studioPanels, panelId, widgetId, direction));
  };

  const removeControlWidgetInWorkspace = (panelId: string, widgetId: string) => {
    setStudioPanels(removeControlWidgetFromPanel(studioPanels, panelId, widgetId));
  };

  const moveControlWidgetToPanelInWorkspace = (panelId: string, widgetId: string, targetPanelId: string) => {
    setStudioPanels(
      moveControlWidgetToPanel(studioPanels, {
        sourcePanelId: panelId,
        targetPanelId,
        widgetId,
      }),
    );
  };

  const updatePanelPlotStyle = (panelId: string, plotStyle: StudioPlotStyleConfig | undefined) => {
    const nextPanels = studioPanels.map((panel) => {
      if (panel.id !== panelId) {
        return panel;
      }
      return {
        ...panel,
        plotStyle,
        invalidPlotStyle: undefined,
      };
    });
    setStudioPanels(nextPanels);
  };

  const deploy = async (action: 'run' | 'shortcut' | 'export') => {
    if (!activeTabId || !activeTab || !window.gr4StudioShell?.deploy) return;
    let token = activeTab.document.nativeFileToken;
    const dirty = serializedSnapshot.contentHash !== activeTab.document.lastPersistedContentHash;
    if (dirty || !token || !activeTab.document.hasWritableBacking) {
      if (!window.confirm('Save the current graph before continuing?')) return;
      updateTabSnapshot(activeTabId, currentSnapshot, { dirty });
      const result = await saveTab(activeTabId, 'save');
      if (result.kind !== 'success') return;
      token = useGraphTabsStore.getState().tabs.find(tab => tab.id === activeTabId)?.document.nativeFileToken;
    }
    if (!token) throw Error('Save the document to a local Studio file first.');
    await window.gr4StudioShell.deploy(action, token);
  };

  const commandsAvailable = !standalone && !busy && !pendingDestructiveAction && !editingBlockId && !plotStyleEditorPanelId && !isDiagnosticsOpen && !renameDocument && !isRecentDocumentsOpen;
  const runtimeAvailable = commandsAvailable && Boolean(activeTabId) && !activeRuntimeContext?.busy;
  const verifying = Boolean(activeRuntimeContext?.sessionId && !activeRuntimeContext.session);
  const canRun = runtimeAvailable && !verifying && !activeRuntimeContext?.busy && Boolean(runtimeView) && runtimeView?.executionState !== 'running';
  const canStop = runtimeAvailable && !activeRuntimeContext?.busy && Boolean(activeRuntimeContext?.sessionId) && runtimeView?.executionState === 'running';
  const canOpenDisplay = runtimeAvailable && Boolean(activeRuntimeContext?.session) && runtimeView?.executionState === 'running' && applicationMode !== 'in_app';
  const canDeleteSession = runtimeAvailable && !verifying && !activeRuntimeContext?.busy && Boolean(activeRuntimeContext?.sessionId);
  useStudioCommands(standalone ? {} : {
    new: { enabled: commandsAvailable, execute: handleCreateTab },
    open: { enabled: commandsAvailable, execute: () => handleOpenCommand() },
    openRecent: { enabled: commandsAvailable, execute: (id) => {
      const entry = recentEntries.find((item) => item.id === id);
      if (!entry) throw new Error('This recent file is no longer available. Open Manage Recent or select the file again.');
      return handleOpenCommand(entry);
    } },
    manageRecent: { enabled: commandsAvailable, execute: () => { setLastError(null); setIsRecentDocumentsOpen(true); } },
    clearRecent: { enabled: commandsAvailable && recentEntries.length > 0, execute: async () => {
      setLastError(null);
      await recentDocuments.clear();
      await refreshRecentDocuments();
      setLastStatusMessage(recentDocuments.warning ?? 'Recent files cleared.');
    } },
    save: { enabled: commandsAvailable && saveEnabled, execute: handleSaveCurrentDocument },
    saveAs: { enabled: commandsAvailable && Boolean(activeTabId), execute: handleSaveAsCurrentDocument },
    runApplication: { enabled: canRun, execute: () => deploy('run') },
    shortcut: { enabled: commandsAvailable && Boolean(activeTabId), execute: () => deploy('shortcut') },
    exportApplication: { enabled: commandsAvailable && Boolean(activeTabId), execute: () => deploy('export') },
    rename: { enabled: commandsAvailable && Boolean(activeTabId), execute: handleRenameCurrentDocument },
    closeTab: { enabled: commandsAvailable && tabs.length > 1, execute: () => activeTabId && handleCloseTab(activeTabId) },
    graph: { enabled: commandsAvailable, checked: activeCenterView === 'graph', execute: () => setActiveCenterView('graph') },
    variables: { enabled: commandsAvailable, checked: activeCenterView === 'variables', execute: () => setActiveCenterView('variables') },
    workspace: { enabled: commandsAvailable, checked: activeCenterView === 'workspace', execute: () => setActiveCenterView('workspace') },
    application: { enabled: commandsAvailable && applicationMode === 'in_app', checked: activeCenterView === 'application', execute: () => setActiveCenterView('application') },
    catalog: { enabled: commandsAvailable, checked: !isLeftPanelCollapsed, execute: () => setIsLeftPanelCollapsed((value) => !value) },
    inspector: { enabled: commandsAvailable, checked: !isRightPanelCollapsed, execute: () => setIsRightPanelCollapsed((value) => !value) },
    sessions: { enabled: commandsAvailable, checked: isSessionsDrawerOpen, execute: () => setIsSessionsDrawerOpen((value) => !value) },
    run: { enabled: canRun, execute: runActiveTab },
    stop: { enabled: canStop, execute: () => activeTabId && stopSessionForTab(activeTabId) },
    openDisplay: { enabled: canOpenDisplay, execute: openActiveDisplayApplication },
    deleteSession: { enabled: canDeleteSession, execute: () => activeTabId && deleteSessionAndShowGraph(activeTabId) },
    diagnostics: { enabled: commandsAvailable, execute: () => setIsDiagnosticsOpen(true) },
  });
  useDesktopCommands((error) => setLastError(error instanceof Error ? error.message : String(error)), recentEntries);

  // Share submission, runtime identities, live variable propagation and the
  // instrument plan. No graph canvas, editor windows or detached client.
  if (standalone) {
    if (!activeTabId || !activeRuntimeContext || !activeTab || editorBoundTabIdRef.current !== activeTabId)
      return null;
    const failed = blockDetails.failed;
    return <StandaloneApplication title={applicationTitle} workspaces={workspaces}
      sessionId={runtimeSessionId} owner={displayOwner} execution={activeExecution}
      executionState={runtimeView?.executionState} busy={activeRuntimeContext.busy}
      completed={activeRuntimeContext.session?.completionReason === 'completed'}
      disconnected={activeRuntimeContext.disconnected}
      preparationError={failed >= 0 ? 'Block unavailable · ' + uniqueBlockTypes[failed] : undefined}
      ready={blockDetailsByType.size === uniqueBlockTypes.length} error={runError || documentError}
      panelEntries={renderedWorkspacePanelEntries} layout={workspaceLayout}
      onUpdateVariableValue={updateVariableValueByName}
      start={() => {
        setLastError(null);
        void runTab(activeTabId, serializedSnapshot.document, { blockDetailsByType, editorNodes: nodes });
      }}
      stop={async () => {
        // Stop immediately. Carry only valid changes into the private snapshot
        // after this exact session has stopped, never into the source file.
        const stopping = stopSessionForTab(activeTabId);
        try {
          if (!activeExecution) return;
          const next = nodesForRestart(activeExecution, nodes, blockDetailsByType);
          const variables = studioVariables.map(variable => {
            const binding = activeRuntimeVariableOverrides[variable.name];
            return binding?.kind === 'literal' && variable.binding.kind === 'literal' ? { ...variable, binding } : variable;
          });
          buildCurrentGraphSubmissionFromEditorSnapshot({
            ...currentSnapshot, nodes: next, metadata: { ...currentSnapshot.metadata, studioVariables: variables },
          }, { blockDetailsByType });
          await stopping;
          const context = useRuntimeSessionStore.getState().contextsByTabId[activeTabId];
          if (context?.sessionId === runtimeSessionId && context.session?.state === 'stopped' &&
              useEditorStore.getState().nodes === nodes) useEditorStore.setState({ nodes: next, studioVariables: variables });
        } catch (error) {
          setLastError('Could not retain settings for restart. ' + String(error));
        }
      }} />;
  }

  return (
    <div className="h-screen overflow-hidden bg-slate-900 text-slate-100 flex flex-col">
      {isRecentDocumentsOpen && <RecentDocumentsDialog history={recentDocuments} error={documentError}
        onOpen={handleOpenCommand} onClose={() => setIsRecentDocumentsOpen(false)} />}
      {!desktopMenus && !presentation && <header
        className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 border-b border-border/60 bg-panel px-3"
        onKeyDown={handleNavigationKey}
      >
        <div className="flex shrink-0 items-center gap-2">
          <StudioMark className="h-6 w-6" />
          <h1 className="hidden text-base font-semibold sm:block">GR4 Studio</h1>
        </div>
        <div className="flex shrink-0 items-center border-l border-border/60 pl-2">
          <details data-file-menu className="relative">
            <summary className="toolbar-button cursor-pointer list-none">
              File
              <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" aria-hidden="true">
                <path d="m2.5 4 3.5 3.5L9.5 4" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </summary>
            <div className="absolute left-0 z-40 mt-1 max-h-[calc(100dvh-6rem)] w-64 overflow-y-auto rounded border border-slate-700 bg-slate-900 p-1 shadow-lg [&_button]:font-normal">
              <button
                type="button"
                onClick={() => executeStudioCommand('new')}
                disabled={busy}
                className="w-full rounded px-2 py-1 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                New
              </button>
              <button
                type="button"
                onClick={() => executeStudioCommand('open')}
                disabled={busy}
                title={openTooltip}
                className="w-full rounded px-2 py-1 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                Open...
              </button>
              <RecentDocumentsMenu entries={recentEntries} enabled={commandsAvailable} onRefresh={refreshRecentDocuments} />
              <button
                type="button"
                onClick={() => executeStudioCommand('save')}
                disabled={busy || !saveEnabled}
                title={saveTooltip}
                className="w-full rounded px-2 py-1 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => executeStudioCommand('saveAs')}
                disabled={busy || !activeTabId}
                title={saveAsTooltip}
                className="w-full rounded px-2 py-1 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                Save As...
              </button>
              <button
                type="button"
                onClick={() => executeStudioCommand('rename')}
                disabled={busy || !activeTabId}
                className="w-full rounded px-2 py-1 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                Rename...
              </button>
              <p className="mt-1 border-t border-slate-700 px-2 pt-1 text-xs text-slate-400">
                {capabilityIndicatorText}
              </p>
            </div>
          </details>

          <button
            type="button"
            onClick={() => executeStudioCommand('open')}
            disabled={busy}
            title={`${openTooltip} (Ctrl/⌘+O)`}
            className="toolbar-button"
          >
            Open...
          </button>
          <button
            type="button"
            onClick={() => executeStudioCommand('save')}
            disabled={busy || !saveEnabled}
            title={`${saveTooltip} (Ctrl/⌘+S)`}
            className="toolbar-button"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => executeStudioCommand('saveAs')}
            disabled={busy || !activeTabId}
            title={`${saveAsTooltip} (Ctrl/⌘+Shift+S)`}
            className="toolbar-button"
          >
            Save As...
          </button>
        </div>
        <span role="status" title={fileStatus} className="ml-auto min-w-0 truncate text-xs text-slate-300">{fileStatus}</span>
        <div className="flex min-w-0 max-w-full items-center gap-3 text-xs text-slate-300">
          {isControlPlaneWasmEnabled() ? (
            <WasmBackendPill />
          ) : (
            <span
              className="truncate"
              title={transportDiagnosticsTitle}
            >
              Backend
            </span>
          )}
          <StatusBadge status={connectionStatus} />
        </div>
      </header>}

      {!presentation && <GraphTabsBar
        tabs={tabs}
        activeTabId={activeTabId}
        sessionByTabId={sessionByTabId}
        onSelectTab={setActiveTab}
        onCreateTab={() => executeStudioCommand('new')}
        onCloseTab={handleCloseTab}
        onOpenSessions={desktopMenus ? undefined : () => executeStudioCommand('sessions')}
        canCreate={commandsAvailable}
      />}

      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 border-b border-border bg-panel pl-1 pr-2"
        onKeyDown={handleNavigationKey}>
        {presentation && <>
          <button className="inspector-button shrink-0" onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            setPresenting(false);
            setActiveCenterView('workspace');
          }}>Back to Design</button>
          <span className="truncate text-sm font-medium">{applicationTitle}</span>
        </>}
        {!presentation && <div ref={workspaceNav.viewport} className="navigation-scroll max-w-full" onWheel={scrollHorizontally}>
          <nav aria-label="Workspace views" className="view-navigation">
            {studioViews.map(({ command, label, title }) => {
              if (command === 'application' && applicationMode !== 'in_app') return null;
              const active = activeCenterView === command;
              return (
                <button
                  key={command}
                  ref={active ? workspaceNav.current : null}
                  type="button"
                  title={title}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => executeStudioCommand(command)}
                >
                  {label}
                </button>
              );
            })}
          </nav>
        </div>}
        {activeCenterView === 'application' && <>
          {!presentation && <button className="inspector-button" onClick={() => setPresenting(true)}>Present</button>}
          <Fullscreen />
        </>}
        {activeCenterView === 'graph' && selectedNodeId && commandsAvailable && (
          <div className="flex min-h-8 min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:thin] [&>div]:shrink-0">
            {authoring}
            <ParameterInstrument selectedId={selectedNodeId} graph={extensionGraph()} added={() => setActiveCenterView('workspace')} />
          </div>
        )}
        <div role="group" aria-label="Execution" className="ml-auto flex max-w-full items-center gap-2">
          {runtimeView && activeTabId && (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeCenterView !== 'application' && undo?.tabId === activeTabId &&
                <button className="inspector-button" onClick={undoDefaults}>Undo defaults</button>}
              {activeCenterView === 'workspace' && activeExecution && submittedNodeIdentities &&
                <button className="inspector-button" onClick={() => openDefaults()}>Review defaults</button>}
              {verifying ? <button className="inspector-button" disabled={activeRuntimeContext?.busy}
                onClick={() => void useRuntimeSessionStore.getState().refreshTab(activeTabId)}>
                {activeRuntimeContext?.disconnected ? 'Disconnected · Retry' : 'Reconnecting…'}
              </button> : <span className="toolbar-status mr-2 capitalize" data-runtime-status={runtimeView.executionState} aria-live="polite">
                {runtimeView.executionState}
              </span>}
              {activeExecution && !submittedNodeIdentities && <>
                <span role="status" className="text-xs text-amber-200">
                  {activeRuntimeContext?.expired ? 'Control expired · Read only' : 'Read only'}
                </span>
                {activeRuntimeContext?.recovery &&
                  <button className="inspector-button" disabled={activeRuntimeContext.busy || blockDetailsByType.size !== uniqueBlockTypes.length}
                    title={'Verify the graph and restore control of ' + activeRuntimeContext.sessionId}
                    onClick={() => void useRuntimeSessionStore.getState().restoreControl(activeTabId, () => {
                      if (editorBoundTabIdRef.current !== activeTabId || pendingEditorLoadRef.current) return;
                      const snapshot = useEditorStore.getState().getGraphSnapshot();
                      return { nodes: snapshot.nodes, document: graphDocumentFromEditor(snapshot), catalog: blockDetailsByType };
                    })}>Restore control</button>}
              </>}
              <button
                type="button"
                onClick={() => executeStudioCommand('run')}
                disabled={!canRun}
                data-resolved-block-details={blockDetailsByType.size}
                aria-label={presentation ? "Start" : "Run"}
                title={runButtonTitle(runtimeView.runIntent)}
                className={presentation ? "toolbar-button text-emerald-200" : "toolbar-button toolbar-icon text-emerald-200"}
              >
                <svg viewBox="0 0 16 16" className="mx-auto h-3.5 w-3.5 fill-current" aria-hidden="true">
                  <path d="M4 2.5v11l8-5.5z" />
                </svg>
                {presentation && <span className="pr-2 text-xs">Start</span>}
              </button>

              {applicationMode !== 'in_app' && (
                <button
                  type="button"
                  onClick={() => executeStudioCommand('openDisplay')}
                  disabled={!canOpenDisplay}
                  aria-label="Open display" title="Open display"
                  className="toolbar-button toolbar-icon text-cyan-200"
                >
                  <svg viewBox="0 0 16 16" className="mx-auto h-3.5 w-3.5 fill-current" aria-hidden="true">
                    <path d="M2.5 3.5h11v7h-11zM4 12h8v1H4z" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                onClick={() => executeStudioCommand('stop')}
                disabled={!canStop}
                aria-label="Stop" title="Stop"
                className={presentation ? "toolbar-button text-amber-200" : "toolbar-button toolbar-icon text-amber-200"}
              >
                <svg viewBox="0 0 16 16" className="mx-auto h-3.5 w-3.5 fill-current" aria-hidden="true">
                  <rect x="3.5" y="3.5" width="9" height="9" rx="1" />
                </svg>
                {presentation && <span className="pr-2 text-xs">Stop</span>}
              </button>

              {!presentation && <button
                type="button"
                onClick={() => executeStudioCommand('deleteSession')}
                disabled={!canDeleteSession}
                title="Delete session"
                aria-label="Delete session"
                className="toolbar-button toolbar-icon text-rose-200"
              >
                <svg viewBox="0 0 16 16" className="mx-auto h-3.5 w-3.5 fill-current" aria-hidden="true">
                  <path d="M6 2.5h4l.6 1.5H13v1H3v-1h2.4zM4.5 6h7l-.6 7.3a1 1 0 0 1-1 .9H6.1a1 1 0 0 1-1-.9z" />
                </svg>
              </button>}
            </div>
          )}
        </div>
      </div>

      {(documentError || runError) && (
        <div role="alert" className="max-h-40 shrink-0 overflow-auto break-words border-b border-rose-900 bg-rose-950/30 px-4 py-2 text-sm text-rose-200">
          {documentError && <p>{documentError}</p>}
          {runError && <p>{runError}</p>}
        </div>
      )}
      {(recoveryWarning || recoveryArchive.length > 0) && (
        <div role="alert" className="max-h-40 shrink-0 overflow-auto border-b border-amber-900 bg-amber-950/30 px-4 py-2 text-sm text-amber-200">
          {recoveryWarning}
          {recoveryArchive.length > 0 && (
            <details>
              <summary className="cursor-pointer underline">Download unrestored graphs ({recoveryArchive.length})</summary>
              <p>Studio could not restore these drafts automatically. Download the originals to keep or repair them.</p>
              {recoveryArchive.map(({ displayName, content }, index) => {
                const filename = `recovered-${index + 1}.gr4s`;
                return (
                  <button key={filename} className="block underline" onClick={() => triggerDownload(window, filename, content)}>
                    Download {displayName} as {filename}
                  </button>
                );
              })}
            </details>
          )}
        </div>
      )}
      {showUnsupportedNotice && !capabilities.canSaveInPlace && (
        <div className="shrink-0 border-b border-amber-900 bg-amber-950/30 px-4 py-2 text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>
            This browser does not support direct file save/open. gr4-studio will use upload/download fallback. For desktop-style file save behavior, use a Chromium-based browser.
          </span>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') {
                dismissUnsupportedBrowserNotice(window.localStorage);
              }
              setShowUnsupportedNotice(false);
            }}
            className="rounded border border-amber-700/70 bg-amber-900/35 px-2 py-1 text-sm text-amber-100 hover:bg-amber-800/45"
          >
            Dismiss
          </button>
        </div>
      )}

      <main
        className="min-h-0 flex-1 overflow-hidden grid transition-[grid-template-columns] duration-150"
        style={{ gridTemplateColumns: instrumentsOpen ? '0 minmax(0, 1fr) 0' : getStudioShellGridTemplate(isLeftPanelCollapsed, isRightPanelCollapsed) }}
      >
        <aside hidden={instrumentsOpen} className="min-h-0 overflow-hidden border-r border-border bg-panel">
          <div className={isLeftPanelCollapsed ? 'hidden' : 'h-full'}>
            <BlockCatalogPanel
              onCollapse={() => setIsLeftPanelCollapsed(true)}
              searchFocusToken={catalogSearchFocusToken}
            />
          </div>
          {isLeftPanelCollapsed ? (
            <div className="flex h-full justify-center pt-2">
              <SidePanelToggleButton
                direction="right"
                label="Expand block catalog"
                onClick={() => setIsLeftPanelCollapsed(false)}
              />
            </div>
          ) : null}
        </aside>

        <section className="col-start-2 relative min-h-0 overflow-hidden bg-slate-950 flex flex-col">
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {customEditor(editor)}
            {floating.render(customEditor)}
            {activeCenterView === 'graph' ? (
              <GraphEditorPanel
                portsByNode={portsByNode}
                blockDetailsByType={blockDetailsByType}
                graphId={activeTabId ?? 'no-active-tab'}
                key={`${activeTabId ?? 'no-active-tab'}:${activeTab?.document.internalDocumentId ?? 'no-document'}`}
                onOpenBlockProperties={setEditingBlockId}
                isBlockPropertiesOpen={Boolean(editingBlockId)}
                commandsDisabled={!commandsAvailable || isSessionsDrawerOpen}
              />
            ) : activeCenterView === 'variables' ? (
              <VariablesView
              variables={studioVariables}
              resolvedGraph={resolvedGraph}
              variableControlNames={variableControlNames}
              onCreateVariable={handleCreateVariable}
              onUpdateVariable={handleUpdateVariable}
              onRemoveVariable={removeVariable}
              onCreateVariableControl={handleCreateVariableControl}
              onRemoveVariableControl={handleRemoveVariableControl}
            />
            ) : (
              <OwnedDisplay key={displayOwner} ownerKey={displayOwner}>
                <Instruments
                  key={`${activeTabId}:${activeTab?.document.internalDocumentId}:${activeExecution}`}
                  panelEntries={renderedWorkspacePanelEntries}
                  draft={canDraft && activeTabId ? graphDraft(activeTabId) : undefined}
                  transition={activeRuntimeContext?.disconnected ? 'Disconnected' : activeRuntimeContext?.busy || verifying ? 'Connecting…' :
                    activeExecution && !submittedNodeIdentities ? 'Monitoring only' : undefined}
                  layout={workspaceLayout}
                  executionState={runtimeView?.executionState}
                  onSaveConfig={presentation ? undefined : (id, configVersion, config) => {
                    useEditorStore.setState(state => ({
                      studioPanels: state.studioPanels.map(panel =>
                        panel.kind !== 'control' && panel.id === id ? { ...panel, configVersion, config } : panel),
                    }));
                  }}
                  onUpdateVariableValue={updateVariableValueByName}
                  presentation={presentation}
                  design={activeCenterView === 'workspace'}
                  editPlot={setPlotStyleEditorPanelId}
                  library={activeCenterView === 'workspace' && commandsAvailable ? {
                    graph: extensionGraph(activeRuntimeContext?.session, variableTargetsKnown),
                    nodes: nodes.filter(node => (node.executionMode ?? 'active') === 'active'),
                    details: blockDetailsByType,
                    transportFor: node => String(resolvedGraphForRuntime.parametersByNodeId[node.instanceId]?.transport?.value ??
                      node.parameters.transport?.value ??
                      blockDetailsByType.get(node.blockTypeId)?.parameters.find(field => field.name === 'transport')?.defaultValue ?? ''),
                    graphEditable: !activeRuntimeContext?.busy && (!activeRuntimeContext?.sessionId || activeRuntimeContext.session?.state === 'stopped'),
                    onAddContract: (node, contract) => useEditorStore.setState(state => ({
                      nodes: state.nodes.map(current => current.instanceId === node.instanceId ? appendTransportContract(current, contract) : current),
                    })),
                    addVisualization: (node, view, stream, transport) => {
                      const panel = visualizationPanel(studioPanels, node, view);
                      if (!node.stream) useEditorStore.setState(state => ({
                        nodes: state.nodes.map(current => current.instanceId !== node.instanceId ? current : {
                          ...current, stream,
                          parameters: current.parameters.transport?.value === transport ? current.parameters : {
                            ...current.parameters, transport: { value: transport, bindingKind: 'literal' as const },
                          },
                        }),
                      }));
                      setStudioPanels([...studioPanels, panel]);
                      return panel.id;
                    },
                  } : undefined}
                  renameControlPanel={renameControlPanel}
                  editControls={activeCenterView === 'workspace' ? panelId => ({
                    panelId, isEditable: true,
                    controlPanelOptions: studioPanels.flatMap(panel => panel.kind === 'control'
                      ? [{ id: panel.id, title: panel.title, widgetCount: panel.widgets.length }] : []),
                    onWidgetLayoutChange: layout => updateControlPanelLayout(panelId, layout),
                    onUpdateWidgetLabel: updateControlWidgetLabelInWorkspace,
                    onUpdateWidgetInputKind: updateControlWidgetInputKindInWorkspace,
                    onUpdateWidgetSliderConfig: updateControlWidgetSliderConfigInWorkspace,
                    onMoveWidget: moveControlWidgetInWorkspace,
                    onRemoveWidget: removeControlWidgetInWorkspace,
                    onMoveWidgetToPanel: moveControlWidgetToPanelInWorkspace,
                  }) : undefined}
                />
              </OwnedDisplay>
            )}
            <PlotStyleModal
              open={Boolean(activePlotStyleEditorEntry)}
              panelEntry={activePlotStyleEditorEntry}
              studioPalettes={effectiveStudioPlotPalettes}
              onClose={() => setPlotStyleEditorPanelId(null)}
              onApply={({ panelId, plotStyle, studioPalettes: nextStudioPalettes }) => {
                updatePanelPlotStyle(panelId, plotStyle);
                setStudioPlotPalettes(nextStudioPalettes);
              }}
            />
          </div>
        </section>

        <aside hidden={instrumentsOpen} className="min-h-0 overflow-hidden border-l border-border bg-panel">
          <div className={isRightPanelCollapsed ? 'hidden' : 'h-full'}>
            <OpenDefaults.Provider value={openDefaults}>
              <InspectorPanel portsByNode={portsByNode} onCollapse={() => setIsRightPanelCollapsed(true)} />
            </OpenDefaults.Provider>
          </div>
          {isRightPanelCollapsed ? (
            <div className="flex h-full justify-center pt-2">
              <SidePanelToggleButton
                direction="left"
                label="Expand inspector"
                onClick={() => setIsRightPanelCollapsed(false)}
              />
            </div>
          ) : null}
        </aside>
      </main>

      {!presentation && <BackendConsoleDrawer statusContent={desktopMenus ? (
        <DesktopStatusBarContent message={fileStatus} backendMode={config.backendMode} controlPlaneBaseUrl={config.controlPlaneBaseUrl} connectionStatus={connectionStatus} />
      ) : undefined} />}
      {review && review.tabId === activeTabId && review.execution === activeExecution && runtimeSessionId && (
        <ReviewDefaults execution={activeExecution} sessionId={runtimeSessionId} catalog={blockDetailsByType}
          block={review.block} close={closeReview} applied={applied} />
      )}
      {renameDocument && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70" role="dialog" aria-modal="true" aria-label="Rename document">
          <form className="w-96 rounded border border-slate-700 bg-slate-900 p-4" onSubmit={(event) => { event.preventDefault(); applyRename(); }} onKeyDown={(event) => { if (event.key === 'Escape') setRenameDocument(null); }}>
            <label className="block text-sm" htmlFor="document-name">Document name</label>
            <input id="document-name" autoFocus value={renameDocument.name} onChange={(event) => setRenameDocument({ ...renameDocument, name: event.target.value })} className="mt-2 w-full rounded border border-slate-600 bg-slate-950 p-2 text-base" />
            <div className="mt-4 flex justify-end gap-2 text-sm">
              <button type="button" onClick={() => setRenameDocument(null)} className="rounded border border-slate-600 px-3 py-1">Cancel</button>
              <button type="submit" disabled={!renameDocument.name.trim()} className="rounded border border-emerald-600 px-3 py-1 disabled:opacity-50">Rename</button>
            </div>
          </form>
        </div>
      )}
      {isDiagnosticsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70" role="dialog" aria-modal="true" aria-label="Control plane diagnostics">
          <div className="w-[48rem] max-w-[95vw] rounded border border-slate-700 bg-slate-900 p-4">
            <button type="button" autoFocus onClick={() => setIsDiagnosticsOpen(false)} onKeyDown={(event) => { if (event.key === 'Escape') setIsDiagnosticsOpen(false); }} className="rounded border border-slate-600 px-3 py-1 text-sm">Close diagnostics</button>
            <ControlPlaneDiagnostics defaultOpen showUnavailable />
          </div>
        </div>
      )}

      <GlobalSessionsDrawer
        open={isSessionsDrawerOpen}
        onClose={() => setIsSessionsDrawerOpen(false)}
        onJumpToTab={setActiveTab}
        activeTabId={activeTabId}
      />

      {editingBlockId && (
        <BlockPropertiesModal
          instanceId={editingBlockId}
          onClose={() => setEditingBlockId(null)}
        />
      )}

      {pendingDestructiveAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-slate-950/60" />
          <div className="relative w-[30rem] max-w-[calc(100%-2rem)] rounded border border-slate-700 bg-slate-900 p-4 shadow-xl">
            <h2 className="text-base font-semibold text-slate-100">
              Save changes to {tabs.find((tab) => tab.id === pendingDestructiveAction.tabId)?.document.displayName ?? STUDIO_UNTITLED_NAME}?
            </h2>
            <p className="mt-2 text-base text-slate-300">
              Your changes will be lost if you don&apos;t save them.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void onUnsavedDialogSave()}
                disabled={busy}
                className="rounded border border-emerald-700/70 bg-emerald-900/35 px-3 py-1.5 text-sm text-emerald-100 hover:bg-emerald-800/45"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetTabId = pendingDestructiveAction.tabId;
                  setPendingDestructiveAction(null);
                  performCloseTab(targetTabId);
                }}
                disabled={busy}
                className="rounded border border-amber-700/70 bg-amber-900/30 px-3 py-1.5 text-sm text-amber-100 hover:bg-amber-800/40"
              >
                Don&apos;t Save
              </button>
              <button
                type="button"
                onClick={() => setPendingDestructiveAction(null)}
                disabled={busy}
                className="rounded border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm text-slate-100 hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
