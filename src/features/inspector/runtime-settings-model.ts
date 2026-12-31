import { isWideInteger, matchingParameterChoice } from '../block-properties/parameter-presentation';
import { validateStudioProperties } from '../block-properties/studio-properties';
import { isDescriptorBindingHiddenParameter } from '../graph-editor/runtime/studio-managed-runtime-authoring';
import type { BlockParameterMeta } from '../../lib/api/block-details';
import { isRuntimeSettingsValue, type RuntimeSettingsObject, type RuntimeSettingsValue } from '../../lib/api/block-settings';
import { ApiClientError } from '../../lib/api/client';
import type { SessionRecord } from '../../lib/api/sessionsApi';
import type { GraphDriftState } from '../runtime-session/store/runtimeSessionStore';

export type RuntimeSettingsAvailability =
  | {
      state: 'ready';
      sessionId: string;
      uniqueName: string;
    }
  | {
      state: 'unavailable';
      reason: string;
    };

export function resolveRuntimeSettingsAvailability(params: {
  session: SessionRecord | null | undefined;
  sessionId: string | null | undefined;
  selectedNodeRuntimeName: string | null | undefined;
  graphDriftState: GraphDriftState | null | undefined;
}): RuntimeSettingsAvailability {
  if (!params.selectedNodeRuntimeName) {
    return { state: 'unavailable', reason: 'Select a block to inspect runtime settings.' };
  }

  if (!params.sessionId) {
    return { state: 'unavailable', reason: 'No session linked to this tab.' };
  }

  if (!params.session || params.session.state !== 'running') {
    return { state: 'unavailable', reason: 'Linked session is not running.' };
  }

  if (params.graphDriftState === 'out-of-sync') {
    return {
      state: 'unavailable',
      reason: 'Graph changed since the linked runtime snapshot; refresh or rerun before editing runtime settings.',
    };
  }

  if (params.graphDriftState !== 'in-sync') {
    return { state: 'unavailable', reason: 'This tab has no verified submission for the linked session.' };
  }

  return {
    state: 'ready',
    sessionId: params.sessionId,
    uniqueName: params.selectedNodeRuntimeName,
  };
}

// Core omits update_policy for an ordinary writable setting. Missing metadata
// is different: there is no evidence that the target is writable.
export function runtimeWriteRestriction(parameter: BlockParameterMeta | undefined): string | undefined {
  if (!parameter) return 'Setting metadata is unavailable.';
  if (parameter.readOnly || !parameter.mutable) return 'Read-only setting.';
  switch (parameter.updatePolicy) {
    case undefined: return parameter.valueType || parameter.declaredType || parameter.enumChoices?.length
      ? undefined : 'Setting type unavailable.';
    case 'stopped': return 'Requires a stopped block. Edit the graph and start a new run.';
    case 'topology': return 'Changes port topology. Edit the graph and start a new run.';
    default: return 'Unknown update policy. Live editing is disabled.';
  }
}

// Validate the original text before any conversion. Other settings supply context
// for checks such as axis ordering, but a stale choice must not block unrelated edits.
export function prepareRuntimeSetting(
  blockTypeId: string, parameter: BlockParameterMeta, draft: RuntimeSettingsValue, current: RuntimeSettingsObject = {},
): { value: RuntimeSettingsValue } | { error: string } {
  const restriction = runtimeWriteRestriction(parameter);
  if (restriction) return { error: restriction };
  if (draft === null) return { error: 'Enter a setting value.' };
  if (typeof draft === 'number' && isWideInteger(parameter)) {
    if (!Number.isSafeInteger(draft)) return { error: 'Enter an exact decimal integer.' };
    draft = String(draft);
  }
  const { name } = parameter;
  const values = Object.fromEntries(Object.entries({ ...current, [name]: draft })
    .filter(([key]) => !isDescriptorBindingHiddenParameter(blockTypeId, key))
    .map(([key, entry]) => [key, { value: String(entry ?? ''), bindingKind: 'literal' as const }]));
  const errors = validateStudioProperties(blockTypeId, values, [parameter], name);
  if (Object.keys(errors).length) return { error: Object.values(errors).join(' ') };

  if (typeof draft !== 'string') return { value: draft };
  // The settings API uses decimal strings for 64-bit integers.
  if (isWideInteger(parameter)) {
    return /^[+-]?\d+$/.test(draft.trim()) ? { value: draft.trim() } : { error: 'Enter a whole number.' };
  }
  if (parameter.oneOf) {
    const selected = matchingParameterChoice(parameter, parameter.oneOf.map(String), draft);
    const choice = parameter.oneOf.find(value => String(value) === selected);
    if (choice !== undefined) return { value: choice };
  }
  if (parameter.valueType === 'bool' && (draft === 'true' || draft === 'false')) return { value: draft === 'true' };
  if (typeof current[name] === 'number' || parameter.valueType === 'float' || parameter.valueType === 'int') {
    const value = Number(draft);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(draft.trim()) || !Number.isFinite(value)) return { error: 'Enter a valid number.' };
    if (parameter.valueType === 'int' && !Number.isSafeInteger(value)) return { error: 'Enter a safe whole number.' };
    return { value };
  }
  return { value: draft };
}

export function toRuntimeSettingsErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'NETWORK') {
      return 'Failed to reach control plane.';
    }

    if (error.code === 'PARSE') {
      return 'Control plane returned an unexpected runtime settings payload.';
    }

    if (error.status === 409) {
      return 'Linked session is not running.';
    }

    if (error.status === 404) {
      return 'Runtime block was not found in the linked session.';
    }

    if (error.status === 400) {
      const details = `${error.details ?? ''} ${error.message}`.toLowerCase();
      if (details.includes('array')) {
        return error.details || error.message;
      }
      if (details.includes('payload') || details.includes('json') || details.includes('shape')) {
        return 'Runtime settings payload was rejected by the backend.';
      }
      return error.message;
    }

    if (error.status === 408 || error.status === 504) {
      return 'Timed out while waiting for the runtime settings reply.';
    }

    const details = `${error.details ?? ''} ${error.message}`.toLowerCase();
    if (details.includes('timeout')) {
      return 'Timed out while waiting for the runtime settings reply.';
    }
    if (details.includes('not running')) {
      return 'Linked session is not running.';
    }
    if (details.includes('block not found')) {
      return 'Runtime block was not found in the linked session.';
    }
    if (details.includes('unsupported')) {
      return 'Runtime settings payload was rejected by the backend.';
    }

    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Unknown runtime settings error.';
}

export function parseRuntimeSettingsArray(
  text: string, parameter?: Pick<BlockParameterMeta, 'declaredType' | 'valueType'>,
): RuntimeSettingsValue[] {
  // Core includes fixed extents and spells complex_float32_vector as complex32_vector.
  const vectorType = parameter?.declaredType ?? parameter?.valueType ?? '';
  const floating = /^(?:float|complex|complex_float)(?:32|64)_vector(?:\[\d+\])?$/.test(vectorType);
  let value: unknown;
  let unsafeInteger = false;
  try {
    // A finite float readback may look integral even outside the safe integer range.
    // Keep the precision guard for integer lists and unknown element types.
    value = JSON.parse(text, floating ? undefined : (_key, item) => {
      if (Number.isInteger(item) && !Number.isSafeInteger(item)) unsafeInteger = true;
      return item;
    });
  } catch {
    throw new Error('Enter a JSON list, for example [107000000, 108000000].');
  }
  if (unsafeInteger) {
    throw new Error('Quote large integers as decimal strings, for example ["9007199254740993"].');
  }
  if (!Array.isArray(value) || !isRuntimeSettingsValue(value)) {
    throw new Error('Enter a JSON list with valid finite values.');
  }
  return value;
}

// Graph literals still store collection syntax as text. Objects and nested lists
// need a richer graph value contract before they can be copied without loss.
export function runtimeSettingToGraphLiteral(value: RuntimeSettingsValue): string | undefined {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value) && value.every((element) => element !== null && typeof element !== 'object')) {
    return JSON.stringify(value);
  }
  return undefined;
}
