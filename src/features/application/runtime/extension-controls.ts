import { controlRange } from '../../control-panels/control-range';
import { parameterChoices } from '../../block-properties/parameter-presentation';
import type { ControlBinding, ControlState, Json } from '../../../../sdk/extension';
import type { RuntimeSettingsValue } from '../../../lib/api/block-settings';
import type { BindingVariable, ResolvedTarget } from './named-bindings';
import { ReplacedSample } from '../../runtime-session/model/control-service';
import { scopedSettings } from '../../runtime-session/model/scoped-settings';

type ControlTarget = Exclude<ResolvedTarget, { kind: 'measurement' }>;
type Scope = {
  sessionId?: string;
  execution?: string;
  current(): boolean;
  signal: AbortSignal;
  variable(id: string): BindingVariable | undefined;
  updateVariable(name: string, value: string | number | boolean): void;
  writable: boolean;
  draft?: {
    read(): Json | undefined;
    save(value: Json): void;
  };
  constraints?: import('../../../../sdk/extension').ControlConstraints;
};

export function extensionControl(target: ControlTarget, scope: Scope) {
  const { sessionId, execution, signal, current } = scope;
  const field = target.kind === 'parameter' ? target.field : undefined;
  const variable = target.kind === 'variable' ? target.variable : undefined;
  const access = target.kind === 'parameter' && sessionId && execution && scopedSettings({
    sessionId, execution, nodeId: target.node.id, parameters: [target.field], current, signal,
  });
  const writable = scope.writable && (target.kind === 'parameter' ? target.writable && Boolean(access || scope.draft) : target.variable.writable);
  const listeners = new Set<(state: ControlState) => void>();
  // Retain readback between manual refresh() calls even with zero listeners.
  const unpin = access && access.observe(() => {
    if (listeners.size) notify();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visible = false;
  let reading = false;
  let lastAcceptance = 0;
  let fault: string | undefined;
  let sent: Json | undefined;

  function state(): ControlState {
    const stale = signal.aborted || !current();
    if (variable) {
      const effective = scope.variable(variable.id)?.value;
      return { source: 'variable', requested: sent, effective, pending: false, stale: stale || effective === undefined,
        unconfirmed: sent !== undefined && sent !== effective, error: fault };
    }
    if (scope.draft) {
      const effective = scope.draft.read();
      return { source: 'graph', requested: sent, effective, pending: false, stale: stale || effective === undefined,
        unconfirmed: false, error: fault };
    }
    const observed = access && field ? access.snapshot(field.name) : undefined;
    return { source: 'runtime', pending: false, unconfirmed: false, ...observed, stale: stale || !observed || observed.stale,
      error: fault ?? observed?.error };
  }

  function notify() {
    if (signal.aborted) return;
    const snapshot = state();
    for (const listener of listeners) {
      try { listener(snapshot); }
      catch (error) { console.warn('[gr4-studio:extensions] binding observer failed', error); }
    }
  }

  async function refresh() {
    signal.throwIfAborted();
    if (!current()) throw new DOMException('Binding expired.', 'AbortError');
    fault = undefined;
    if (access) {
      const result = await access.read();
      if (field && !Object.prototype.hasOwnProperty.call(result, field.name)) {
        throw Error('The runtime returned no value for ' + field.name);
      }
    }
    else notify();
  }

  async function sample() {
    clearTimeout(timer);
    if (!visible || !listeners.size || signal.aborted || reading || !access) return;
    // Keep the previous effective value during a burst. Poll after the
    // queue drains, including writes made through another handle.
    if (access.busy()) {
      timer = setTimeout(sample, 60);
      return;
    }
    reading = true;
    try { await refresh(); }
    catch (cause) {
      // A session may already report running while submission is busy.
      // Cancellation revokes access immediately, but isn't a rejected edit.
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) fault = String(cause);
      notify();
    }
    finally {
      reading = false;
      if (visible && listeners.size && !signal.aborted) {
        const waiting = state().unconfirmed && performance.now() - lastAcceptance < 2500;
        timer = setTimeout(sample, waiting ? 150 : 1000);
      }
    }
  }

  function checkWrite(value: Json) {
    signal.throwIfAborted();
    if (!writable || !current()) throw Error('Binding is unavailable or read only.');
    fault = undefined;
    const { minimum, maximum } = scope.constraints ?? {};
    if (minimum !== undefined || maximum !== undefined) {
      const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
      if (!Number.isFinite(numeric) || minimum !== undefined && numeric < minimum || maximum !== undefined && numeric > maximum) {
        fault = 'Outside the declared range.';
        notify();
        throw Error(fault);
      }
    }
  }

  async function write(value: Json, gesture?: symbol, terminal = false) {
    checkWrite(value);
    if (scope.draft) {
      try { scope.draft.save(value); }
      catch (error) {
        fault = String(error);
        notify();
        throw error;
      }
      sent = value;
      notify();
    } else if (variable) {
      if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean' ||
          typeof value === 'number' && !Number.isFinite(value) || typeof value !== typeof variable.value) {
        throw Error('Incompatible variable value.');
      }
      const active = scope.variable(variable.id);
      if (!active?.writable || active.name !== variable.name) throw Error('Variable is unavailable.');
      sent = value;
      scope.updateVariable(active.name, value);
      notify();
    } else if (access && field) {
      try {
        await access.stage({ [field.name]: value as RuntimeSettingsValue }, gesture, terminal);
        lastAcceptance = performance.now();
        clearTimeout(timer);
        if (!signal.aborted && visible && listeners.size) timer = setTimeout(sample, 25);
      } catch (error) {
        if (error instanceof ReplacedSample) return;
        if (signal.aborted) throw error;
        fault = String(error);
        notify();
        throw error;
      }
    }
  }

  function dispose() {
    clearTimeout(timer);
    listeners.clear();
  }
  signal.addEventListener('abort', () => {
    if (unpin) unpin();
    dispose();
  }, { once: true });

  const handle: ControlBinding = {
    kind: target.kind, descriptor: Object.freeze({
      ...controlRange(field, scope.constraints),
      declaredType: field?.declaredType, updatePolicy: field?.updatePolicy, defaultValue: field?.defaultValue,
      label: field?.label ?? variable?.name ?? '', type: field?.valueType ?? typeof variable?.value,
      choices: field && parameterChoices(field), writable,
    }),
    state, refresh, write: value => write(value),
    observe(listener) {
      signal.throwIfAborted();
      listeners.add(listener);
      try { listener(state()); }
      catch (error) {
        listeners.delete(listener);
        throw error;
      }
      void sample();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) dispose();
      };
    },
    gesture() {
      const gesture = Symbol();
      let ended = false;
      return {
        sample(value) {
          if (ended) return Promise.reject(Error('Gesture has ended.'));
          return write(value, gesture);
        },
        finish(value) {
          if (ended) return Promise.reject(Error('Gesture has ended.'));
          ended = true;
          return write(value, gesture, true);
        },
      };
    },
  };

  let previous = scope.draft ? scope.draft.read() : variable?.value;
  return {
    handle, checkWrite,
    update(next: boolean) {
      if (visible !== next) {
        visible = next;
        if (visible) void sample();
        else clearTimeout(timer);
      }
      const effective = scope.draft ? scope.draft.read() : variable && scope.variable(variable.id)?.value;
      if ((scope.draft || variable) && previous !== effective) {
        previous = effective;
        notify();
      }
    },
  };
}
