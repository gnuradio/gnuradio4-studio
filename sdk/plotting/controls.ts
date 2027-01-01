// SPDX-License-Identifier: MIT
import type { ControlBinding, ControlState, ExtensionModule, Json, PanelState } from '../index.js';

export interface ControlSpec {
  binding: string;
  label: string;
  widget: 'number' | 'slider' | 'log' | 'knob' | 'toggle' | 'select' | 'meter' | 'status';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  choices?: readonly string[];
}

export function engineering(value: number, unit: string) {
  if (!Number.isFinite(value)) return '—';
  // Do not prepend SI prefixes to scaled, compound or provider-defined units.
  const power = value && /^(Hz|s|V|A|W|Ω|F|H|m|T|Pa|J|K)$/.test(unit)
    ? Math.max(-4, Math.min(4, Math.floor(Math.log10(Math.abs(value)) / 3))) : 0;
  const prefix = ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G', 'T'][power + 4];
  return (value / (1000 ** power)).toLocaleString('en-US', { maximumSignificantDigits: 6 }) + ' ' + prefix + unit;
}

export function parseField(text: string, type?: string): string | number {
  const draft = text.trim();
  if (!draft) throw Error('Enter a value.');
  if (/^(?:std::)?u?int(?:64(?:_t)?)?$/i.test(type ?? '')) {
    if (!/^-?\d{1,20}$/.test(draft)) throw Error('Enter decimal digits.');
    return draft;
  }
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([pnuµmkMGT]?)$/.exec(draft);
  if (!match) throw Error('Enter a number with an optional SI prefix.');
  const factor: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, '': 1 };
  const value = Number(match[1]) * factor[match[2]];
  if (!Number.isFinite(value)) throw Error('Enter a finite value.');
  return value;
}

export function control(root: HTMLElement, handle: ControlBinding, spec: ControlSpec) {
  const { descriptor } = handle;
  const min = spec.min === undefined ? descriptor.minimum : Math.max(spec.min, descriptor.minimum ?? -Infinity);
  const max = spec.max === undefined ? descriptor.maximum : Math.min(spec.max, descriptor.maximum ?? Infinity);
  if (spec.unit && descriptor.unit && descriptor.unit !== spec.unit) throw Error('Unit mismatch for ' + spec.binding);
  if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max)) ||
      (min !== undefined && max !== undefined && min > max)) throw Error('Invalid range for ' + spec.binding);
  const step = spec.step ?? descriptor.step;
  const unit = descriptor.unit || spec.unit || '';
  const kind = spec.widget;
  if (step !== undefined && !(Number.isFinite(step) && step > 0)) throw Error('Step must be positive.');
  const ranged = kind === 'slider' || kind === 'log' || kind === 'knob';
  const exact = /^(?:std::)?u?int(?:64(?:_t)?)?$/i.test(descriptor.type ?? '');
  if (ranged && (min === undefined || max === undefined || !(min < max) ||
      (kind === 'log' && min <= 0) || exact && (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)))) {
    throw Error('Invalid range for ' + spec.binding);
  }
  const row = document.createElement('div');
  const title = document.createElement('span');
  title.textContent = spec.label;
  const value = document.createElement('output');
  const message = document.createElement('small');
  message.setAttribute('role', 'status');
  const field = document.createElement(kind === 'select' ? 'select' : 'input');
  field.setAttribute('aria-label', spec.label);
  field.disabled = !descriptor.writable;
  const display = document.createElement('meter');
  const showMeter = kind === 'meter' && min !== undefined && max !== undefined && min < max;
  if (showMeter) {
    display.min = min;
    display.max = max;
  }
  display.setAttribute('aria-label', spec.label);
  const passive = kind === 'meter' || kind === 'status';
  row.style.cssText = 'display:grid;gap:6px;align-content:start;min-width:0;padding:10px;border:1px solid #808b9f55;border-radius:9px';
  field.style.cssText = 'width:100%;min-width:0;accent-color:var(--control-accent,currentColor);color:inherit;background:transparent';
  value.style.cssText = 'font:600 14px monospace;font-variant-numeric:tabular-nums;overflow-wrap:anywhere';
  message.style.cssText = 'min-height:1.3em;overflow-wrap:anywhere';
  row.append(title);
  if (!passive) row.append(field);
  if (showMeter) { display.style.width = '100%'; row.append(display); }
  row.append(value, message);
  root.append(row);
  let gesture: ReturnType<ControlBinding['gesture']> | undefined;
  let editing = false;

  function displayError(error: unknown) {
    if (!row.parentElement) return;
    field.setAttribute('aria-invalid', 'true');
    message.textContent = String(error);
  }

  function edit() {
    try {
      const number = parseField(field.value, ranged ? 'float' : descriptor.type);
      const raw = kind === 'log' ? Math.exp(Number(number)) : number;
      const snapped = ranged && step && min !== undefined ? min + Math.round((Number(raw) - min) / step) * step : raw;
      const result = ranged && typeof snapped === 'number' ? Number(snapped.toPrecision(12)) : snapped;
      if (min !== undefined && Number(result) < min || max !== undefined && Number(result) > max) {
        throw Error('Outside the configured range.');
      }
      return result;
    } catch (error) {
      displayError(error);
    }
  }

  if (field instanceof HTMLSelectElement) {
    const choices = spec.choices?.filter(choice => !descriptor.choices || descriptor.choices.includes(choice)) ?? descriptor.choices;
    if (!choices?.length) throw Error('Choices required for ' + spec.binding);
    for (const choice of choices) field.add(new Option(choice, choice));
    field.onchange = () => { void handle.write(field.value).catch(displayError); };
  } else if (kind === 'toggle') {
    field.type = 'checkbox';
    field.onchange = () => { void handle.write(field.checked).catch(displayError); };
  } else if (ranged && min !== undefined && max !== undefined) {
    field.type = 'range';
    field.min = String(kind === 'log' ? Math.log(min) : min);
    field.max = String(kind === 'log' ? Math.log(max) : max);
    field.step = kind === 'log' ? String((Math.log(max) - Math.log(min)) / 500) : String(step ?? (max - min) / 500);
    // A native range emits both input and change on each keyboard step.
    // Keyboard repeats are separate ordered writes. Only pointer motion samples
    // use the gesture queue and require a terminal command.
    let pointerActive = false;
    field.onpointerdown = event => {
      if (event.isPrimary && event.button === 0) pointerActive = true;
    };
    field.oninput = () => {
      const next = edit();
      if (next === undefined) return;
      if (!pointerActive) {
        void handle.write(next).catch(displayError);
        return;
      }
      gesture ??= handle.gesture();
      void gesture.sample(next).catch(displayError);
    };
    const complete = () => {
      pointerActive = false;
      if (!gesture) return;
      const next = edit();
      const drag = gesture;
      gesture = undefined;
      if (drag && next !== undefined) void drag.finish(next).catch(displayError);
    };
    field.onchange = complete;
    field.onpointerup = complete;
    field.onlostpointercapture = complete;
    const cancel = () => {
      pointerActive = false;
      gesture = undefined;
      render(handle.state());
    };
    field.addEventListener('pointercancel', cancel);
    field.onblur = complete;
    if (kind === 'knob') {
      const wheel = document.createElement('div');
      wheel.style.cssText = 'width:72px;height:72px;border-radius:100%;display:grid;justify-items:center;place-self:center;touch-action:none;cursor:ns-resize;background:radial-gradient(circle at 45% 35%,#4b5765,#18222f 70%);box-shadow:inset 0 0 0 2px #798392,0 3px 6px #0007';
      const pointer = document.createElement('div');
      pointer.style.cssText = 'width:3px;border-radius:3px;height:27%;margin-top:8%;background:var(--control-accent,#86e0d1)';
      wheel.append(pointer);
      field.before(wheel);
      const turn = () => {
        const fraction = (field.valueAsNumber - min) / (max - min);
        wheel.style.transform = 'rotate(' + (fraction * 280 - 140) + 'deg)';
      };
      field.addEventListener('input', turn);
      wheel.onpointerdown = event => {
        if (field.disabled || event.button || !event.isPrimary) return;
        event.preventDefault();
        field.focus();
        wheel.setPointerCapture(event.pointerId);
        pointerActive = true;
        const start = field.valueAsNumber;
        wheel.onpointermove = move => {
          if (move.pointerId !== event.pointerId || !wheel.hasPointerCapture(move.pointerId)) return;
          field.valueAsNumber = start + (event.clientY - move.clientY) * (max - min) / (move.shiftKey ? 1400 : 140);
          field.dispatchEvent(new Event('input'));
        };
      };
      wheel.onpointercancel = cancel;
      wheel.onlostpointercapture = () => { wheel.onpointermove = null; complete(); };
    }
  } else if (!passive) {
    field.inputMode = exact ? 'numeric' : 'decimal';
    field.oninput = () => { editing = true; };
    field.onkeydown = event => {
      if (event.key === 'Enter') field.blur();
      if (event.key === 'Escape') { editing = false; render(handle.state()); field.blur(); }
    };
    field.onblur = () => {
      if (!editing) return;
      editing = false;
      const next = edit();
      if (next !== undefined) void handle.write(next).catch(displayError);
    };
  }

  function render(state: ControlState) {
    const actual = state.effective;
    const shown: Json | undefined = state.pending ? state.requested : actual;
    const number = Number(actual);
    value.textContent = actual == null ? '—' : typeof actual === 'number' ? engineering(actual, unit) : String(actual);
    if (Number.isFinite(number)) display.value = number;
    if (state.stale) {
      editing = false;
      gesture = undefined;
    }
    field.disabled = !descriptor.writable || state.stale;
    if (!editing && !gesture && shown != null) {
      if (field instanceof HTMLInputElement && kind === 'toggle') field.checked = shown === true;
      else field.value = kind === 'log' ? String(Math.log(Number(shown))) : String(shown);
      if (ranged) field.setAttribute('aria-valuetext', String(shown) + ' ' + unit);
      if (kind === 'knob' && min !== undefined && max !== undefined && field.previousElementSibling instanceof HTMLElement) {
        field.previousElementSibling.style.transform = 'rotate(' + (280 * (Number(shown) - min) / (max - min) - 140) + 'deg)';
      }
    }
    field.setAttribute('aria-invalid', String(Boolean(state.error)));
    row.dataset.status = state.error ? 'error' : state.stale ? 'stale' :
      state.pending ? 'pending' : state.unconfirmed ? 'unconfirmed' : 'ready';
    message.textContent = state.error ?? (state.saturated ? 'Block busy · queue full' : state.pending ? 'Pending' : state.stale ? 'Stale' :
      state.unconfirmed ? 'Awaiting ' + String(state.accepted ?? state.requested) : descriptor.writable || passive ? '' : 'Read only');
  }
  const release = handle.observe(render);
  return () => { release(); row.remove(); };
}

export type FormSpec = { groups: { title: string; controls: ControlSpec[] }[] };
export function form(spec: FormSpec): ExtensionModule {
  return { mount(root, context, initial) {
    const cleanup: (() => void)[] = [];
    root.style.cssText = 'height:100%;overflow:auto;padding:10px;font:14px system-ui;color-scheme:dark';
    function update(state: PanelState) {
      root.style.background = state.theme.surface;
      root.style.color = state.theme.text;
      root.style.setProperty('--control-accent', state.theme.accent);
    }
    update(initial);
    for (const group of spec.groups) {
      const section = document.createElement('fieldset');
      section.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:6px 0 12px';
      const legend = document.createElement('legend');
      legend.textContent = group.title;
      section.append(legend);
      root.append(section);
      for (const spec of group.controls) {
        const binding = context.bindings[spec.binding];
        // Missing optional handles are absent. Required fields are checked before mount.
        if (!binding) continue;
        if (binding.kind === 'measurement') throw Error('Expected a control for ' + spec.binding);
        cleanup.push(control(section, binding, spec));
      }
    }
    return { update, destroy() { for (const release of cleanup) release(); } };
  } };
}
