import type { BlockParameterMeta } from '../../lib/api/block-details';
import type { ControlConstraints } from '../../../sdk/extension';
import type { StudioControlWidgetSliderConfig } from '../graph-document/model/studio-workspace';
import { panelExtensions } from '../workspace/model/panel-extensions';
import { isWideInteger } from '../block-properties/parameter-presentation';

// Shortest decimal with the identical native float value (e.g. 0.2f).
export function displayNumber(value: number, meta?: BlockParameterMeta) {
  if (meta?.declaredType === 'float32' && Number.isFinite(value)) {
    for (let digits = 1; digits <= 9; digits++) {
      const candidate = Number(value.toPrecision(digits));
      if (Math.fround(candidate) === Math.fround(value)) return candidate;
    }
  }
  return value;
}

export function controlRange(meta?: BlockParameterMeta, preference?: ControlConstraints) {
  const integer = /^(?:std::)?u?int/.test(meta?.declaredType ?? meta?.valueType ?? '');
  const nativeMin = typeof meta?.minimum === 'number' ? displayNumber(meta.minimum, meta) : undefined;
  const nativeMax = typeof meta?.maximum === 'number' ? displayNumber(meta.maximum, meta) : undefined;
  const min = Math.max(nativeMin ?? -Infinity, preference?.minimum ?? -Infinity);
  const max = Math.min(nativeMax ?? Infinity, preference?.maximum ?? Infinity);
  const step = preference?.step;
  return {
    minimum: Number.isFinite(min) ? min : undefined, maximum: Number.isFinite(max) ? max : undefined,
    minimumExcluded: min === nativeMin && meta?.minimumExcluded,
    maximumExcluded: max === nativeMax && meta?.maximumExcluded,
    unit: meta?.unit || preference?.unit,
    step: step && Number.isFinite(step) && step > 0 && (!integer || Number.isInteger(step)) ? step : integer ? 1 : undefined,
  };
}

// Only unambiguous self editor hints for the exact reflected setting can
// supply generic increments. Never import another view's writable range.
export function widgetRange(type?: string, meta?: BlockParameterMeta, slider?: StudioControlWidgetSliderConfig) {
  const steps = new Set(type && meta ? panelExtensions(type).flatMap(editor =>
    Object.values(editor.bindings).flatMap(spec => spec.kind === 'parameter' && spec.self === meta.name &&
      spec.step && (!spec.declaredType || spec.declaredType === meta.declaredType) &&
      (!spec.type || spec.type === meta.valueType) && (!spec.unit || spec.unit === meta.unit) ? [spec.step] : [])) : []);
  const range = controlRange(meta, {
    minimum: slider?.min, maximum: slider?.max, step: slider?.step ?? (steps.size === 1 ? [...steps][0] : undefined),
  });
  const { minimum: min, maximum: max } = range;
  const bounded = min !== undefined && max !== undefined && min < max && !isWideInteger(meta) &&
    !range.minimumExcluded && !range.maximumExcluded;
  return { min, max, step: range.step ?? 'any' as const, bounded };
}
