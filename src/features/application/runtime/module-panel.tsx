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
import { snapshots } from './snapshot-hub';
import { validateModuleConfig } from './module-config';
import { loadVerifiedModule } from './verified-module';

const protectedFields = new Set([
  'name', 'unique_name', 'alias', 'transport', 'endpoint', 'stream', 'stream_id', 'payload_format', 'topic', 'compute_domain',
  'binary_snapshot', 'input_chunk_size', 'output_chunk_size', 'stride', 'disconnect_on_done', 'ui_constraints',
  '__proto__', 'constructor', 'prototype',
]);

type Props = {
  entry: WorkspacePanelViewModel;
  view: VisualizationAssociation & { module: NonNullable<VisualizationAssociation['module']> };
  details: BlockDetails;
  wire: 'binary' | 'text' | 'json';
  execution?: PanelState['execution'];
  save?: (id: string, version: number, values: Values) => void;
};
type Subscription = { consume: (frame: Frame) => void | Promise<void>; release?: () => void };

export function ModulePanel(props: Props) {
  const { entry, view, details, wire } = props;
  const { panel, nodeBlockTypeId } = entry;
  const source = entry.source?.legacy ? undefined : entry.source;
  const root = useRef<HTMLDivElement>(null);
  const controller = useRef<{ update(): void }>();
  const latest = useRef(props);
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
    currentTheme.current = appearance;
    detachedRef.current = detached;
    controller.current?.update();
  });
  useEffect(() => {
    const element = root.current;
    if (!element || panel.kind === 'control') return;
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
    const safeFields = details.parameters.filter(field => !protectedFields.has(field.name));
    const readable = safeFields.filter(field => view.module.read.includes(field.name));
    const writable = safeFields.filter(field => view.module.write.includes(field.name) && !runtimeWriteRestriction(field));
    const settings = source && scopedSettings({
      sessionId: source.sessionId, execution: source.execution, nodeId, parameters: writable, current, signal: lifetime.signal,
    });

    const ticker = setInterval(refreshStatus, 1000);

    function destroy() {
      clearInterval(ticker);
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      observer?.disconnect();
      resolution?.removeEventListener('change', onResolution);
      document.removeEventListener('visibilitychange', update);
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
      if (!visible || !source) {
        subscription.release?.();
        subscription.release = undefined;
        return;
      }
      if (subscription.release) return;
      subscription.release = snapshots.subscribe(source, {
        status(state, message) {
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

    function readState(): PanelState {
      const width = element?.clientWidth ?? 0;
      const height = element?.clientHeight ?? 0;
      visible = width > 0 && height > 0 && !document.hidden;
      if (!visible) { connection = 'none'; connectionReason = undefined; }
      for (const subscription of subscriptions) sync(subscription);
      return {
        size: { width, height, pixelRatio: window.devicePixelRatio || 1 }, visible,
        execution: latest.current.execution ?? 'idle', connection, connectionReason,
        theme: currentTheme.current,
        canReadSettings: current() && readable.length > 0, canWriteSettings: current() && writable.length > 0,
        config: { version: view.module.configVersion, values: config, persistent: Boolean(latest.current.save) },
      };
    }

    function update() {
      if (!ready || lifetime.signal.aborted) return;
      try {
        const panelNow = latest.current.entry.panel;
        if (panelNow.kind !== 'control' && panelNow.config !== configRecord) {
          configRecord = panelNow.config;
          config = validateModuleConfig(configRecord === undefined ? {} : configRecord);
        }
        instance?.update(readState());
      } catch (error) { fail(error); }
    }

    function onResolution() {
      resolution?.removeEventListener('change', onResolution);
      resolution = window.matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)');
      resolution.addEventListener('change', onResolution);
      update();
    }

    const settingsRequired = () => {
      if (!settings || !current()) throw Error('Runtime settings are unavailable.');
      return settings;
    };
    const context: PanelContext = {
      signal: lifetime.signal, panelId: panel.id, visualizationId: view.visualizationId, bindingId: view.bindingId!,
      block: { typeId: details.blockTypeId, instanceName: nodeId, parameters: safeFields.map(field => ({
        name: field.name, type: field.valueType, defaultText: field.defaultValue, choices: field.enumChoices,
        readable: readable.includes(field), writable: writable.includes(field),
      })) },
      run: source && { sessionId: source.sessionId, executionId: source.execution },
      source: source && { streamId: source.streamId, transport: source.transport, payloadFormat: source.format },
      subscribe(consume) {
        lifetime.signal.throwIfAborted();
        if (!source) return () => {};
        if (subscriptions.size >= 8) throw Error('Too many subscriptions for this panel.');
        const subscription: Subscription = { consume };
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
      const mounted = module.mount(element, context, readState());
      if (!mounted || typeof mounted.destroy !== 'function') throw Error('Mount must return an instance with destroy.');
      instance = mounted;
      if (typeof mounted.update !== 'function') throw Error('Mount must return an instance with update.');
      if (mountSavedConfig || savedVersion !== targetVersion) latest.current.save?.(panel.id, targetVersion, config);
      ready = true;
      observer = new ResizeObserver(update);
      observer.observe(element);
      document.addEventListener('visibilitychange', update);
      onResolution();
    })().catch(fail);
    return () => { controller.current = undefined; destroy(); };
    // The common panel host keys this subtree by binding, module and source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return error
    ? <div role="status" className="p-2 break-words">Visualization failed. {error}
        <details><summary>{view.bindingId}</summary>Check the installed module, review changes before approval and reload Studio.</details>
      </div>
    : <div className="flex h-full min-h-0 flex-col">
        {(status || notice) && <div role="status" className="max-h-16 overflow-auto break-words text-xs">{[status, notice].filter(Boolean).join(' · ')}</div>}
        <div ref={root} className="min-h-0 w-full flex-1 overflow-auto" />
      </div>;
}
