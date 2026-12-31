import { runtimeWriteRestriction } from '../../inspector/runtime-settings-model';
import { getBlockSettings, isRuntimeSettingsValue, setBlockSettings, type RuntimeSettingsObject } from '../../../lib/api/block-settings';
import { isCollectionParameter, type BlockParameterMeta } from '../../../lib/api/block-details';
import { getSession } from '../../../lib/api/sessionsApi';
import { executionKey } from './stream-identity';

type SettingsBinding = {
  sessionId: string;
  execution: string;
  nodeId: string;
  parameters: readonly BlockParameterMeta[];
  // Recheck the submitted node as well as the current execution after every await.
  current: () => boolean;
  signal?: AbortSignal;
};

export function validatePatch(writable: readonly BlockParameterMeta[], patch: RuntimeSettingsObject) {
  if (!Object.keys(patch).length) throw new Error('Empty settings patch.');
  for (const [name, value] of Object.entries(patch)) {
    const meta = writable.find(field => field.name === name && !runtimeWriteRestriction(field));
    if (!meta || !isRuntimeSettingsValue(value)) throw new Error(`Invalid or read-only setting: ${name}`);
    const type = meta.valueType ?? '';
    const choices = meta.enumChoices;
    // The Control Plane converts decimal strings against the reflected native type.
    if (!isCollectionParameter(meta) && meta.valueKind !== 'enum' && /^(?:std::)?u?int64(?:_t)?$/i.test(type)) {
      if (!(typeof value === 'string' && /^-?\d{1,20}$/.test(value)) && !Number.isSafeInteger(value)) {
        throw new Error(`Invalid value for ${name}`);
      }
      const integer = BigInt(String(value));
      const unsigned = /uint/i.test(type);
      if (integer < (unsigned ? 0n : -(1n << 63n)) || integer >= (1n << (unsigned ? 64n : 63n))) {
        throw new Error(`Out of range: ${name}`);
      }
      patch[name] = integer.toString();
      continue;
    }
    // Editor literal drafts use strings even for reflected numeric types.
    if (typeof value === 'string' && value.trim() && meta.valueKind !== 'enum' &&
        !isCollectionParameter(meta) && /^(?:u?int|float|double)/i.test(type)) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) throw new Error(`Invalid value for ${name}`);
      patch[name] = numeric;
    }
    if (typeof value === 'string' && /bool/i.test(type) && /^(true|false)$/i.test(value)) {
      patch[name] = value.toLowerCase() === 'true';
    }
    const typed = patch[name];
    if (isCollectionParameter(meta) ? !Array.isArray(value)
      : meta.valueKind === 'enum' ? choices?.length && !choices.includes(String(value))
      : /bool/i.test(type) ? typeof typed !== 'boolean'
      : /(?:^|::)u?int/i.test(type) ? !Number.isSafeInteger(typed) || (/uint/i.test(type) && Number(value) < 0)
      : /float|double/i.test(type) ? typeof typed !== 'number'
      : /string/i.test(type) ? typeof value !== 'string'
      : false) throw new Error(`Invalid value for ${name}`);
  }
}

export function scopedSettings(binding: SettingsBinding) {
  const { sessionId, execution, nodeId, signal } = binding;
  const writable = binding.parameters.filter(meta => !runtimeWriteRestriction(meta));
  const current = () => !signal?.aborted && binding.current();
  const check = () => {
    if (!current()) throw new DOMException('Obsolete settings operation.', 'AbortError');
  };
  async function verify() {
    check();
    const session = await getSession(sessionId, signal);
    check();
    if (session.state !== 'running' || executionKey(session) !== execution) {
      throw new DOMException('Execution changed.', 'AbortError');
    }
  }
  return {
    execution, nodeId, writable, current,
    // A lost link or inactive execution invalidates this particular binding.
    status: () => current() ? 'running' as const : 'obsolete' as const,
    async read() {
      check();
      const values = await getBlockSettings(sessionId, nodeId, signal);
      await verify();
      check();
      return values;
    },
    async stage(patch: RuntimeSettingsObject) {
      const values = structuredClone(patch);
      validatePatch(writable, values);
      await verify();
      check();
      const result = await setBlockSettings(sessionId, nodeId, values, 'staged', signal);
      await verify();
      check();
      if (!result.accepted || result.sessionId !== sessionId || result.block !== nodeId) {
        throw new Error('Settings were not accepted for this block.');
      }
      return result;
    },
  };
}
