import { createPortal } from 'react-dom';
import { InstrumentTools } from '../../../components/instrument-pane';
import { LinkContext, type Coordination } from '../coordination';
import { parameterChoices } from '../../block-properties/parameter-presentation';
import { runtimeWriteRestriction } from '../../inspector/runtime-settings-model';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Connection, Frame, Json, MountedPanel, PanelContext, PanelState, Values } from '../../../../sdk/index';
import type { BlockDetails } from '../../../lib/api/block-details';
import type { RuntimeSettingsObject } from '../../../lib/api/block-settings';
import type { WorkspacePanelViewModel } from '../../workspace/workspace-view';
import type { VisualizationAssociation } from '../../workspace/model/visualization-registry';
import { useTheme } from '../../themes/theme-store';
import { DetachedSettings, editorExecution } from '../../inspector/hooks/use-runtime-block-settings';
import { scopedSettings } from '../../runtime-session/model/scoped-settings';
import type { StreamSource } from '../../runtime-session/model/stream-identity';
import { executionKey } from '../../runtime-session/model/stream-identity';
import type { ExtensionBinding, ExtensionContext, ExtensionModule } from '../../../../sdk/extension';
import type { PanelPlan } from '../panel-plan';
import type { ExpressionBinding } from '../../variables/model/types';
import { extensionControl } from './extension-controls';
import { cellReceiver } from './cell-receiver';
import { snapshots } from './snapshot-hub';
import { validateModuleConfig } from './module-config';
import { loadVerifiedModule } from './verified-module';

const protectedFields = new Set([
  'name', 'unique_name', 'alias', 'transport', 'endpoint', 'stream', 'stream_id', 'payload_format', 'topic', 'compute_domain',
  'binary_snapshot', 'incremental_rows', 'input_chunk_size', 'output_chunk_size', 'stride', 'disconnect_on_done', 'ui_constraints',
  '__proto__', 'constructor', 'prototype',
]);

type Props = {
  named?: Extract<PanelPlan, { rendererId: 'extension' }>;
  variableWrite?: (name: string, binding: ExpressionBinding) => void;
  entry: WorkspacePanelViewModel;
  view: VisualizationAssociation & { module: NonNullable<VisualizationAssociation['module']> };
  details?: BlockDetails;
  wire: 'binary' | 'text' | 'json';
  execution?: PanelState['execution'];
  save?: (id: string, version: number, values: Values) => void;
};
type Subscription = { connected?: boolean; source?: StreamSource; wire: Props['wire']; consume: (frame: Frame) => void | Promise<void>; release?: () => void };

export function ModulePanel(props: Props) {
  const { entry, view, details, wire } = props;
  const { panel, nodeBlockTypeId } = entry;
  const source = entry.source?.legacy ? undefined : entry.source;
  const root = useRef<HTMLDivElement>(null);
  const controller = useRef<{ update(): void }>();
  const latest = useRef(props);
  const links = useContext(LinkContext);
  const tools = useContext(InstrumentTools);
  const [cellPeers, setCellPeers] = useState<number>();
  const linkRef = useRef(links);
  const theme = useTheme();
  const appearance = { id: theme.id, surface: theme.tokens['app.surface'], text: theme.tokens['app.text'], accent: theme.tokens['app.accent'] };
  const currentTheme = useRef(appearance);
  const detached = useContext(DetachedSettings);
  const detachedRef = useRef(detached);
  const [notice, setNotice] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  useLayoutEffect(() => {
    latest.current = props;
    linkRef.current = links;
    currentTheme.current = appearance;
    detachedRef.current = detached;
    controller.current?.update();
  });
  useEffect(() => {
    const element = root.current;
    if (!element || panel.kind === 'control') return;
    const owner = element.ownerDocument;
    const viewport = owner.defaultView ?? window;
    const lifetime = new AbortController();
    let instance: MountedPanel | undefined;
    let observer: ResizeObserver | undefined;
    let resolution: MediaQueryList | undefined;
    let connection: Connection = 'none';
    let connectionReason: string | undefined;
    let receivedAt: number | undefined;
    function refreshStatus() {
      if (lifetime.signal.aborted) return;
      const age = receivedAt === undefined ? undefined : Date.now() - receivedAt;
      const stale = age !== undefined && (connection !== 'open' ||
        (source?.transport !== 'http_snapshot' && age > Math.max(3000, 5 * (source?.updateMs ?? 500))));
      const reason = connection === 'retrying' ? 'Reconnecting' : connection === 'error' ? 'Disconnected' : undefined;
      const messages = [reason, reason && connectionReason, stale && 'Stale · last receipt ' + Math.floor(age / 1000) + ' s ago'];
      setStatus(visible && subscriptions.size ? messages.filter(Boolean).join(' · ') || undefined : undefined);
    }
    let config: Values = {};
    let ready = false;
    let mountSavedConfig = false;
    let configRecord: unknown = panel.config;
    let visible = false;
    const subscriptions = new Set<Subscription>();
    const execution = source?.execution;
    const nodeId = panel.nodeId;
    const current = () => Boolean(source && execution && !lifetime.signal.aborted &&
      (detachedRef.current
        ? detachedRef.current.execution === execution && detachedRef.current.submitted[nodeId] === nodeBlockTypeId
        : editorExecution(source.sessionId, nodeId, nodeBlockTypeId) === execution));
    const safeFields = (details?.parameters ?? []).filter(field => !protectedFields.has(field.name));
    const readable = safeFields.filter(field => view.module.read.includes(field.name));
    const writable = safeFields.filter(field => view.module.write.includes(field.name) &&
      !props.entry.expressionFields?.includes(field.name) && !runtimeWriteRestriction(field));
    const settings = source && scopedSettings({
      sessionId: source.sessionId, execution: source.execution, nodeId, parameters: writable, current, signal: lifetime.signal,
    });

    const ticker = setInterval(refreshStatus, 1000);

    let selection: ReturnType<Coordination['selection']> | undefined;
    let syncSelection: (() => void) | undefined;
    function destroy() {
      selection?.leave();
      selection = undefined;
      clearInterval(ticker);
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      observer?.disconnect();
      resolution?.removeEventListener('change', onResolution);
      owner.removeEventListener('visibilitychange', update);
      for (const subscription of subscriptions) subscription.release?.();
      subscriptions.clear();
      const mounted = instance;
      instance = undefined;
      try { mounted?.destroy(); }
      catch (error) { console.warn('[gr4-studio:visualization] destroy failed', error); }
      finally { element?.replaceChildren(); }
    }

    function fail(reason: unknown) {
      if (lifetime.signal.aborted) return;
      destroy();
      setError(String(reason).slice(0, 500));
    }

    function sync(subscription: Subscription) {
      const { source, wire } = subscription;
      if (!visible || !source) {
        subscription.release?.();
        subscription.release = undefined;
        subscription.connected = false;
        return;
      }
      if (subscription.release) return;
      subscription.release = snapshots.subscribe(source, {
        status(state, message) {
          const open = state === 'open';
          if (subscription.connected !== open) {
            subscription.connected = open;
            if (syncSelection) queueMicrotask(update);
          }
          if (connection === state && connectionReason === message) return;
          connectionReason = message;
          connection = state;
          refreshStatus();
          queueMicrotask(update);
        },
        error: fail,
        async frame(frame) {
          const { data, signal, dropped, reportSequence } = frame;
          if (signal.aborted || lifetime.signal.aborted) return;
          receivedAt = frame.receivedAt;
          const info = { signal, receivedAt, dropped, reportSequence };
          if (wire === 'binary') {
            if (typeof data === 'string') throw Error('Expected a binary frame.');
            await subscription.consume({ ...info, kind: 'binary', bytes: data });
          } else {
            if (typeof data !== 'string') throw Error('Expected a text frame.');
            if (wire === 'text') await subscription.consume({ ...info, kind: 'text', text: data });
            else await subscription.consume({ ...info, kind: 'json', value: frame.json() as Json });
          }
        },
      });
    }

    const controls: ReturnType<typeof extensionControl>[] = [];

    function readState(): PanelState {
      const width = element?.clientWidth ?? 0;
      const height = element?.clientHeight ?? 0;
      visible = width > 0 && height > 0 && !owner.hidden;
      if (!visible) { connection = 'none'; connectionReason = undefined; }
      for (const subscription of subscriptions) sync(subscription);
      for (const control of controls) control.update(visible);
      return {
        size: { width, height, pixelRatio: viewport.devicePixelRatio || 1 }, visible,
        execution: latest.current.execution ?? 'idle', connection, connectionReason,
        theme: currentTheme.current,
        canReadSettings: current() && readable.length > 0, canWriteSettings: current() && writable.length > 0,
        config: { version: view.module.configVersion, values: config, persistent: Boolean(latest.current.save) },
      };
    }

    let previous: PanelState | undefined;
    function update() {
      if (!ready || lifetime.signal.aborted) return;
      try {
        const panelNow = latest.current.entry.panel;
        if (panelNow.kind !== 'control' && panelNow.config !== configRecord) {
          configRecord = panelNow.config;
          config = validateModuleConfig(configRecord === undefined ? {} : configRecord);
        }
        // Graph observations still run on each host commit. Only deliver
        // presentation changes to the renderer, including pixel density.
        const next = readState();
        syncSelection?.();
        if (previous && previous.size.width === next.size.width && previous.size.height === next.size.height &&
            previous.size.pixelRatio === next.size.pixelRatio && previous.visible === next.visible &&
            previous.execution === next.execution && previous.connection === next.connection &&
            previous.connectionReason === next.connectionReason && previous.config.values === next.config.values &&
            previous.config.persistent === next.config.persistent && previous.canReadSettings === next.canReadSettings &&
            previous.canWriteSettings === next.canWriteSettings && previous.theme.id === next.theme.id &&
            previous.theme.text === next.theme.text && previous.theme.surface === next.theme.surface &&
            previous.theme.accent === next.theme.accent) return;
        previous = next;
        instance?.update(next);
      } catch (error) { fail(error); }
    }

    function onResolution() {
      resolution?.removeEventListener('change', onResolution);
      resolution = viewport.matchMedia('(resolution: ' + viewport.devicePixelRatio + 'dppx)');
      resolution.addEventListener('change', onResolution);
      update();
    }

    const settingsRequired = () => {
      if (!settings || !current()) throw Error('Runtime settings are unavailable.');
      return settings;
    };
    const context: PanelContext = {
      signal: lifetime.signal, panelId: panel.id, visualizationId: view.visualizationId, bindingId: view.bindingId!,
      block: { typeId: details?.blockTypeId ?? nodeBlockTypeId ?? '', instanceName: nodeId, parameters: safeFields.map(field => ({
        name: field.name, type: field.valueType, defaultText: field.defaultValue, choices: parameterChoices(field),
        readable: readable.includes(field), writable: writable.includes(field),
      })) },
      run: source && { sessionId: source.sessionId, executionId: source.execution },
      source: source && { streamId: source.streamId, transport: source.transport, payloadFormat: source.format },
      subscribe(consume) {
        lifetime.signal.throwIfAborted();
        if (!source) return () => {};
        if (subscriptions.size >= 8) throw Error('Too many subscriptions for this panel.');
        const subscription: Subscription = { source, wire, consume };
        subscriptions.add(subscription);
        sync(subscription);
        return () => {
          if (!subscriptions.delete(subscription)) return;
          if (!subscriptions.size && connection !== 'none') {
            connection = 'none';
            queueMicrotask(update);
          }
          subscription.release?.();
        };
      },
      async readSettings() {
        if (!readable.length) throw Error('Settings read is forbidden.');
        const values = await settingsRequired().read();
        return Object.fromEntries(readable.filter(field => Object.prototype.hasOwnProperty.call(values, field.name))
          .map(field => [field.name, values[field.name]]));
      },
      async stageSettings(patch) {
        const values = validateModuleConfig(patch);
        if (Object.keys(values).some(name => !writable.some(field => field.name === name))) {
          throw Error('Settings write is forbidden.');
        }
        await settingsRequired().stage(values as RuntimeSettingsObject);
        return { accepted: true };
      },
      saveConfig(values) {
        lifetime.signal.throwIfAborted();
        config = validateModuleConfig(values);
        if (!ready) {
          mountSavedConfig = true;
          return;
        }
        latest.current.save?.(panel.id, view.module.configVersion, config);
        queueMicrotask(update);
      },
      report(level, message) {
        if (!lifetime.signal.aborted) setNotice(message ? level + ' · ' + String(message).slice(0, 500) : undefined);
      },
    };

    function bindExtension({ definition, targets }: NonNullable<Props['named']>): ExtensionContext {
      const graph = entry.graph!;
      const session = graph.session;
      const bindings: Record<string, ExtensionBinding> = Object.create(null);
      const signal = lifetime.signal;
      const writers = new Map<string, (value: Json) => void>();
      for (const [name, target] of Object.entries(targets)) {
        if (target.kind === 'measurement') {
          bindings[name] = {
            kind: target.kind, format: target.format, transport: target.source?.transport,
            subscribe(consume) {
              signal.throwIfAborted();
              if (!target.source) return () => {};
              if (subscriptions.size >= 32) throw Error('Too many subscriptions for this panel.');
              const subscription: Subscription = { consume, source: target.source, wire: target.wire };
              subscriptions.add(subscription);
              sync(subscription);
              return () => {
                if (subscriptions.delete(subscription)) {
                  subscription.release?.();
                  if (syncSelection) queueMicrotask(update);
                }
              };
            },
          };
          continue;
        }
        const spec = definition.bindings[name];
        const run = session?.state === 'running' ? executionKey(session) : undefined;
        const draft = !run && target.kind === 'parameter' && graph.draft;
        const control = extensionControl(target, {
          draft: draft && target.kind === 'parameter' ? {
            read: () => latest.current.entry.graph?.draft?.read(target.node, target.field.name),
            save: value => draft.apply(target.node, { [target.field.name]: value }),
          } : undefined,
          sessionId: session?.id, execution: run, signal,
          current: () => {
            if (signal.aborted) return false;
            if (target.kind === 'variable') return Boolean(latest.current.entry.graph?.variables.some(v =>
              v.id === target.variable.id && v.name === target.variable.name));
            const { id, type } = target.node;
            if (draft) return draft.current(target.node);
            const detached = detachedRef.current;
            return Boolean(run && session && (detached
              ? detached.execution === run && detached.submitted[id] === type
              : editorExecution(session.id, id, type) === run));
          },
          variable: id => latest.current.entry.graph?.variables.find(variable => variable.id === id),
          updateVariable: (key, value) => {
            const write = latest.current.variableWrite;
            if (!write) throw Error('Graph variables are unavailable.');
            write(key, { kind: 'literal', value });
          },
          constraints: spec.kind === 'measurement' ? undefined : {
            unit: spec.unit, minimum: spec.minimum, maximum: spec.maximum, step: spec.step,
          },
          writable: !graph.draft?.readOnly && (target.kind !== 'parameter' || Boolean(draft) || !runtimeWriteRestriction(target.field)) &&
            (target.kind !== 'variable' || Boolean(latest.current.variableWrite)) &&
            spec.kind !== 'measurement' && spec.access === 'write',
        });
        if (target.kind === 'parameter') writers.set(name, control.checkWrite);
        controls.push(control);
        bindings[name] = control.handle;
      }
      return {
        signal, panelId: panel.id, extensionId: definition.key,
        coordinateCells(name, space, columns, rows, receive) {
          signal.throwIfAborted();
          const target = targets[name];
          if (syncSelection || target?.kind !== 'measurement') throw Error('Expected one cell measurement.');
          const stream = target.source;
          setCellPeers(0);
          // Connection in PanelState aggregates all bindings. An open
          // sibling must never keep this particular selection alive.
          const active = () => visible && !!stream && !stream.legacy &&
            Array.from(subscriptions).some(s => s.source === stream && s.connected);
          const receiver = cellReceiver(receive, fail);
          let joined: string | undefined;
          syncSelection = () => {
            const link = linkRef.current;
            const group = active() ? link?.group : undefined;
            if (joined === group) return;
            selection?.leave();
            selection = undefined;
            if (joined) {
              setCellPeers(0);
              receiver.deliver(undefined);
            }
            joined = group;
            if (link && group && stream) {
              selection = link.links.selection(group, stream.execution, JSON.stringify([stream.nodeId, stream.streamId, stream.format]),
                space, columns, rows, cell => {
                  if (signal.aborted) return;
                  receiver.deliver(cell);
                }, setCellPeers);
            }
          };
          return (column, row) => {
            if (!signal.aborted && active() && !receiver.delivering()) selection?.select(column, row);
          };
        },
        async writePatch(values) {
          signal.throwIfAborted();
          const patch: RuntimeSettingsObject = Object.create(null);
          const fields: BlockDetails['parameters'][number][] = [];
          let owner: import('./named-bindings').BindingNode | undefined;
          for (const [name, value] of Object.entries(values)) {
            const target = targets[name];
            const check = writers.get(name);
            if (target?.kind !== 'parameter' || !check) throw Error('Unknown parameter binding: ' + name);
            check(value);
            if (owner && owner !== target.node) throw Error('A settings patch must target one block.');
            owner = target.node;
            if (Object.prototype.hasOwnProperty.call(patch, target.field.name)) throw Error('Duplicate field in settings patch.');
            fields.push(target.field);
            patch[target.field.name] = value as RuntimeSettingsObject[string];
          }
          if (!owner) throw Error('Empty settings patch.');
          if (!session || session.state !== 'running') {
            if (!graph.draft || graph.draft.readOnly) throw Error('No editable graph.');
            graph.draft.apply(owner, patch);
            return;
          }
          const { id, type } = owner;
          const execution = executionKey(session);
          const current = () => {
            const detached = detachedRef.current;
            return detached ? detached.execution === execution && detached.submitted[id] === type
              : editorExecution(session.id, id, type) === execution;
          };
          const access = scopedSettings({ sessionId: session.id, execution, nodeId: id, parameters: fields, current, signal });
          await access.stage(patch);
          // Staging and observation have separate failure semantics.
          void access.read().catch(error => {
            if (!signal.aborted && error?.name !== 'AbortError') context.report('warning', String(error));
          });
        },
        bindings: Object.freeze(bindings), saveConfig: context.saveConfig, report: context.report,
      };
    }

    controller.current = { update };
    void (async () => {
      const targetVersion = view.module.configVersion;
      const savedVersion = panel.configVersion ?? (panel.config === undefined ? targetVersion : undefined);
      if (typeof savedVersion !== 'number' || !Number.isInteger(savedVersion) || savedVersion < 1 || savedVersion > targetVersion) {
        throw Error('Unsupported saved configuration version.');
      }
      config = validateModuleConfig(panel.config === undefined ? {} : panel.config);
      const module = await loadVerifiedModule(view.module.url, view.module.sha256, lifetime.signal);
      if (lifetime.signal.aborted) return;
      if (savedVersion !== targetVersion) {
        if (!module.migrateConfig) throw Error('A configuration migration is required.');
        config = validateModuleConfig(module.migrateConfig(savedVersion, config));
      }
      const initial = readState();
      const mounted = props.named
        ? (module as unknown as ExtensionModule).mount(element, bindExtension(props.named), initial)
        : module.mount(element, context, initial);
      if (!mounted || typeof mounted.destroy !== 'function') throw Error('Mount must return an instance with destroy.');
      if (lifetime.signal.aborted) {
        mounted.destroy();
        return;
      }
      instance = mounted;
      if (typeof mounted.update !== 'function') throw Error('Mount must return an instance with update.');
      if (mountSavedConfig || savedVersion !== targetVersion) latest.current.save?.(panel.id, targetVersion, config);
      ready = true;
      observer = new viewport.ResizeObserver(update);
      observer.observe(element);
      owner.addEventListener('visibilitychange', update);
      onResolution();
    })().catch(fail);
    return () => { controller.current = undefined; destroy(); };
    // The common panel host keys this subtree by binding, module and source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const badge = links?.group && <span className="truncate px-2 text-xs" data-cell-peers={cellPeers}
    title="Open a supporting view in this group with the same stream, coordinates and dimensions.">
    {cellPeers ? '↔ ' + links.group + ' · Linked cells' : cellPeers === 0 ? '◇ ' + links.group + ' · No matching cell peer' : 'Cell linking unavailable'}
  </span>;
  return error
    ? <div role="status" className="p-2 break-words">Visualization failed. {error}
        <details><summary>{view.bindingId}</summary>Check the installed module, review changes before approval and reload Studio.</details>
      </div>
    : <div className="flex h-full min-h-0 flex-col">
        {badge && (tools ? createPortal(badge, tools) : badge)}
        {(status || notice) && <div role="status" className="max-h-16 overflow-auto break-words text-xs">{[status, notice].filter(Boolean).join(' · ')}</div>}
        <div ref={root} className="min-h-0 w-full flex-1 overflow-auto" />
      </div>;
}
