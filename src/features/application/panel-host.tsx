import { Component, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getBlockDetails } from '../../lib/api/block-details';
import { mappingProblem } from '../workspace/model/declarative-contracts';
import type { Values } from '../../../sdk/index';
import { executionKey } from '../runtime-session/model/stream-identity';
import { ModulePanel } from './runtime/module-panel';
import type { PanelPlan } from './panel-plan';
import { PlotPanel } from './plotting/components/plot-panel';
import { WorkspacePanelRenderer } from '../workspace/renderers/panel-renderers';
import type { WorkspaceLiveRendererContext } from '../workspace/renderers/live-renderer-contract';
import type { WorkspacePanelViewModel } from '../workspace/workspace-view';
import { ControlPanelView } from '../control-panels/control-panel-view';
import type { ExpressionBinding } from '../variables/model/types';

function Unavailable({ message }: { message: string }) {
  return <div role="status" className="h-full overflow-auto break-words p-3 text-sm">{message}</div>;
}

class PanelBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <Unavailable message="Visualization failed. Reopen the display to retry." /> : this.props.children;
  }
}

type PanelProps = {
  entry: WorkspacePanelViewModel;
  editControls?: (panelId: string) => Omit<ComponentProps<typeof ControlPanelView>, 'widgets' | 'widgetLayout' | 'onUpdateVariableValue'>;
  executionState?: 'idle' | 'ready' | 'running' | 'stopped' | 'error';
  onSaveConfig?: (id: string, version: number, values: Values) => void;
  onUpdateVariableValue?: (variableName: string, binding: ExpressionBinding) => void;
};

export function PanelHost({ plan, ...props }: PanelProps & { plan: PanelPlan }) {
  if ('rendererId' in plan && plan.rendererId === 'extension') {
    const { definition, targets } = plan;
    const { panel, graph } = props.entry;
    const session = graph?.session;
    const key = JSON.stringify([panel.id, panel.nodeId, definition.key, definition.sha256, session && executionKey(session),
      session?.state, Boolean(graph?.draft), graph?.draft?.readOnly, Object.entries(targets).map(([name, target]) => [name, target.kind,
        target.kind === 'measurement' ? [target.nodeId, target.source] : target.kind === 'variable'
          ? [target.variable.id, target.variable.name, typeof target.variable.value, target.variable.writable]
          : [target.node.id, target.node.type, target.field, target.writable]])]);
    return <PanelBoundary key={key}>
      <article className="h-full min-h-0 flex flex-col overflow-hidden bg-panel">
        <h3 className="px-2 py-1 shrink-0 text-sm font-semibold">{panel.title ?? definition.title}</h3>
        <div className="flex-1 min-h-0">
          <ModulePanel entry={props.entry} named={plan} variableWrite={props.onUpdateVariableValue}
            view={{ visualizationId: definition.key, bindingId: definition.key, kind: 'visualization',
              rendererId: 'module', contracts: [], module: { ...definition, read: [], write: [] } }}
            wire="json" execution={props.executionState} save={props.onSaveConfig} />
        </div>
      </article>
    </PanelBoundary>;
  }
  if ('unavailable' in plan) return <Unavailable message={plan.unavailable} />;
  return (plan.rendererId === 'module' || (plan.rendererId === 'plot' && plan.external)) ? <ExternalPanel {...props} plan={plan} /> : <AvailablePanel {...props} plan={plan} />;
}

type AvailableProps = PanelProps & { plan: Exclude<PanelPlan, { unavailable: string } | { rendererId: 'extension' }> };

function ExternalPanel(props: PanelProps & { plan: Extract<PanelPlan, { rendererId: 'plot' | 'module' }> }) {
  const { nodeBlockTypeId } = props.entry;
  const details = useQuery({
    queryKey: ['block-details', nodeBlockTypeId],
    queryFn: () => getBlockDetails(nodeBlockTypeId!),
    enabled: Boolean(nodeBlockTypeId), staleTime: 60_000, retry: false,
  });
  const problem = mappingProblem(details.data, nodeBlockTypeId ?? '', props.plan.external?.parameters ?? {});
  if (problem) return <Unavailable message={details.isPending ? 'Checking native block metadata…' : problem} />;
  const external = props.plan.external;
  if (details.data && external?.module && props.plan.rendererId === 'module') {
    const { module } = external;
    const identity = JSON.stringify([props.entry.panel.id, props.entry.panel.nodeId, props.entry.bindingSessionId,
      props.entry.source, props.entry.expressionFields, details.data.parameters, external.bindingId, module.sha256, module.url]);
    return <article className="h-full min-h-0 flex flex-col overflow-hidden bg-panel">
      <h3 className="px-2 py-1 shrink-0 text-sm font-semibold">{props.entry.panel.title ?? external.title}</h3>
      <div className="flex-1 min-h-0">
        <ModulePanel key={identity} entry={props.entry} details={details.data} view={{ ...external, module }}
          wire={props.plan.wire} execution={props.executionState} save={props.onSaveConfig} />
      </div>
    </article>;
  }
  return <AvailablePanel {...props} />;
}

function AvailablePanel({ plan, ...props }: AvailableProps) {
  const { panel, bindingSessionId, bindingEndpoint } = props.entry;
  // Changing the panel or binding tears down the existing React effects.
  const identity = JSON.stringify([panel.id, panel.nodeId, plan.rendererId,
    panel.kind !== 'control' && [panel.visualizationId, panel.bindingId], plan.rendererId === 'plot' && plan.decoderId, bindingSessionId, bindingEndpoint, props.entry.source]);
  return (
    <PanelBoundary key={identity}>
      <BuiltinPanel {...props} plan={plan} />
    </PanelBoundary>
  );
}

function BuiltinPanel({
  plan,
  entry,
  executionState,
  editControls,
  onUpdateVariableValue,
}: PanelProps & { plan: Exclude<PanelPlan, { unavailable: string } | { rendererId: 'extension' }> }) {
  const { panel } = entry;
  const container = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const owner = element.ownerDocument;
    const check = () => setVisible(!owner.hidden && element.clientWidth > 0 && element.clientHeight > 0);
    const observer = new (owner.defaultView ?? window).ResizeObserver(check);
    observer.observe(element);
    owner.addEventListener('visibilitychange', check);
    check();
    return () => {
      observer.disconnect();
      owner.removeEventListener('visibilitychange', check);
    };
  }, []);
  // The host key includes the complete source. Session polls can recreate the
  // view model without changing the mounted consumer or its connection.
  const [boundSource] = useState(entry.source);
  const source = visible ? boundSource : undefined;
  const plotSpec = plan.rendererId === 'plot' ? plan.spec : undefined;
  if (panel.kind === 'control') {
    const shellTitle = entry.nodePanelTitle ?? panel.title ?? entry.nodeDisplayName ?? panel.id;
    return (
      <article ref={container} className="h-full bg-panel overflow-hidden flex flex-col min-h-0">
        <h3 className="px-2 py-1 text-sm font-semibold truncate" title={shellTitle}>{shellTitle}</h3>
        <div className="px-2 pb-1 flex-1 min-h-0">
          <ControlPanelView
            {...editControls?.(panel.id)}
            widgets={entry.controlWidgets ?? []}
            widgetLayout={panel.widgetLayout}
            onUpdateVariableValue={onUpdateVariableValue}
          />
        </div>
      </article>
    );
  }

  const shellTitle = plotSpec?.view.title ?? panel.title ?? entry.nodePanelTitle ?? entry.nodeDisplayName ?? panel.nodeId;
  const showShellHeader = !plotSpec && (plan.rendererId !== 'audio' || executionState !== 'running');
  const liveContext: WorkspaceLiveRendererContext = {
    panel: {
      panelId: panel.id,
      nodeId: panel.nodeId,
      kind: panel.kind,
      title: shellTitle,
    },
    binding: {
      source,
      status: entry.bindingStatus ?? 'unsupported',
      transport: entry.bindingTransport,
      endpoint: entry.bindingEndpoint,
      showEndpointInUi: entry.bindingShowEndpointInUi,
      updateMs: entry.bindingUpdateMs,
      sampleRate: entry.bindingSampleRate,
      channels: entry.bindingChannels,
      bufferMs: entry.bindingBufferMs,
      reason: entry.bindingReason,
    },
    dataState:
      entry.bindingStatus === 'invalid'
        ? { kind: 'error', message: 'Binding is invalid for runtime rendering.' }
        : entry.bindingStatus === 'configured'
          ? { kind: 'no-data', reason: 'Live data is not available yet.' }
          : { kind: 'no-data', reason: 'Configure binding to enable runtime rendering.' },
    sessionId: entry.source?.execution ?? entry.bindingSessionId,
    executionState,
  };
  return (
    <article ref={container} className="h-full bg-panel overflow-hidden flex flex-col min-h-0">
      {showShellHeader ? (
        <header className="px-2 py-1 bg-slate-900/55">
          <h3 className="text-sm font-semibold text-slate-100 truncate" title={shellTitle}>
            {shellTitle}
          </h3>
        </header>
      ) : null}
      <div className={`${showShellHeader ? 'p-1' : ''} flex-1 min-h-0`}>
        {plan.rendererId === 'plot' ? (
          <PlotPanel
            spec={plan.spec}
            binding={{
              source,
              decoderId: plan.decoderId,
              requireText: Boolean(plan.external && plan.decoderId === 'dataset-xy-json-v1'),
              status: liveContext.binding.status,
              transport: liveContext.binding.transport,
              endpoint: liveContext.binding.endpoint,
              showEndpointInUi: liveContext.binding.showEndpointInUi,
              updateMs: liveContext.binding.updateMs,
              reason: liveContext.binding.reason,
            }}
            executionState={executionState}
          />
        ) : (
          plan.rendererId === 'control' || plan.rendererId === 'module'
            ? <Unavailable message="Visualization implementation unavailable." />
            : <WorkspacePanelRenderer rendererId={plan.rendererId} liveContext={liveContext} />
        )}
      </div>
    </article>
  );
}
