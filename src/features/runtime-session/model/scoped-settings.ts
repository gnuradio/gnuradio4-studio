import { isWideInteger, matchingParameterChoice, numericConstraintError, parameterChoices } from '../../block-properties/parameter-presentation';
import { runtimeWriteRestriction } from '../../inspector/runtime-settings-model';
import { getBlockSettings, isRuntimeSettingsValue, setBlockSettings, type RuntimeSettingsObject } from '../../../lib/api/block-settings';
import { isCollectionParameter, type BlockParameterMeta } from '../../../lib/api/block-details';
import { getSession } from '../../../lib/api/sessionsApi';
import { blockChannel } from './control-service';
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

export function validatePatch(writable: readonly BlockParameterMeta[], patch: RuntimeSettingsObject, mode: 'live' | 'draft' = 'live') {
  if (!Object.keys(patch).length) throw new Error('Empty settings patch.');
  for (const [name, value] of Object.entries(patch)) {
    const meta = writable.find(field => field.name === name &&
      (mode === 'draft' ? field.mutable && !field.readOnly : !runtimeWriteRestriction(field)));
    if (!meta || !isRuntimeSettingsValue(value)) throw new Error(`Invalid or read-only setting: ${name}`);
    const declared = meta.declaredType ?? meta.valueType ?? '';
    // Use the same exact width and bound checks as the editor for native aliases.
    const type = declared.replace(/^(?:std::)?(u?int(?:8|16|32|64))(?:_t)?$/i, (_, name: string) => name.toLowerCase());
    if (isCollectionParameter(meta)) {
      const vector = /^(.+)_vector(?:\[(\d+)\])?$/.exec(type);
      if (!Array.isArray(value) || !vector || (vector[2] && value.length !== Number(vector[2]))) {
        throw Error('Invalid collection for ' + name);
      }
      const element = { ...meta, declaredType: vector[1], valueType: vector[1], isCollectionLike: false };
      patch[name] = Array.from(value, item => {
        const single = { [name]: item };
        validatePatch([element], single, mode);
        return single[name];
      });
      continue;
    }
    const options = parameterChoices(meta);
    const error = numericConstraintError(type === declared ? meta : { ...meta, declaredType: type }, String(value));
    if (error) throw Error(name + ' ' + error);
    if (options && matchingParameterChoice(meta, options, String(value)) === undefined) {
      throw Error(name + ' must be one of ' + options.join(', '));
    }
    if (meta.valueKind === 'enum') {
      if (typeof value !== 'string' || !options?.includes(value)) throw Error('Invalid choice for ' + name);
      continue;
    }
    if (/^complex(?:_float)?(32|64)$/.test(type)) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 ||
          ![value.real, value.imag].every(v => typeof v === 'number' && (!type.endsWith('32') || Number.isFinite(Math.fround(v))))) {
        throw Error('Expected finite real and imaginary parts for ' + name);
      }
      continue;
    }
    // The Control Plane converts decimal strings against the reflected native type.
    if (/^(?:std::)?u?int$/i.test(type) || /^u?int64$/.test(type)) {
      if (!(typeof value === 'string' && /^-?\d{1,20}$/.test(value)) && !Number.isSafeInteger(value)) {
        throw new Error(`Invalid value for ${name}`);
      }
      const integer = BigInt(String(value));
      // The catalog also emits 'int' for native uint64 (SignalGenerator.seed).
      // In that case the native converter enforces the exact signedness.
      const unsigned = /uint/i.test(type);
      const widePositive = unsigned || type === 'int';
      if (!type.endsWith('64') &&
          (integer < (unsigned ? 0n : -(1n << 63n)) || integer >= (1n << (widePositive ? 64n : 63n)))) {
        throw new Error(`Out of range: ${name}`);
      }
      // Preserve numeric choices for ordinary integers. Decimal text remains
      // lossless for wide types and legacy catalogs that only report 'int'.
      patch[name] = typeof value === 'number' && !isWideInteger(meta) && /^(?:u?int)$/.test(type)
        ? value : integer.toString();
      continue;
    }
    if (/^u?int(8|16|32)$/.test(type)) {
      if (typeof value !== 'number' && typeof value !== 'string') throw Error('Invalid ' + type + ' for ' + name);
      patch[name] = Number(value);
    } else if (/^(?:float(?:32|64)?|double|real|number)$/.test(type)) {
      if (!(typeof value === 'number' || typeof value === 'string' &&
          /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) ||
          !Number.isFinite(type === 'float32' ? Math.fround(Number(value)) : Number(value))) {
        throw Error('Expected a finite ' + type + ' for ' + name);
      }
      patch[name] = Number(value);
    } else if (/^bool(?:ean)?$/.test(type)) {
      if (typeof value === 'string' && /^(true|false)$/i.test(value)) patch[name] = value.toLowerCase() === 'true';
      else if (typeof value !== 'boolean') throw Error('Expected a boolean for ' + name);
    } else if (/^(?:str|(?:std::)?string)$/.test(type)) {
      if (typeof value !== 'string') throw Error('Expected text for ' + name);
    } else throw Error('Missing or unsupported setting type for ' + name);
  }
}

export function scopedSettings(binding: SettingsBinding) {
  const { sessionId, execution, nodeId, signal } = binding;
  const writable = binding.parameters.filter(meta => !runtimeWriteRestriction(meta));
  let obsolete = false;
  const current = () => !obsolete && !signal?.aborted && binding.current();
  const check = () => {
    if (!current()) throw new DOMException('Obsolete settings operation.', 'AbortError');
  };
  // Cache only the immutable target of this binding. Conditional dispatch
  // enforces it at the runtime, including writes queued behind another caller.
  let verifiedId: string | undefined;
  async function verify() {
    check();
    const session = await getSession(sessionId, signal);
    check();
    if (!session.executionId || session.state !== 'running' || executionKey(session) !== execution) {
      obsolete = true;
      throw new DOMException('Execution changed.', 'AbortError');
    }
    verifiedId = session.executionId;
    return verifiedId;
  }
  const channel = () => blockChannel(execution, nodeId);
  return {
    busy: () => channel().busy,
    revision: () => channel().revision,
    snapshot: (name: string) => channel().snapshot(name),
    observe: (listener: () => void) => channel().observe(listener),
    execution, nodeId, writable, current,
    // A lost link or inactive execution invalidates this particular binding.
    status: () => current() ? 'running' as const : 'obsolete' as const,
    async read() {
      check();
      const values = await channel().read(async () => {
        const readback = await getBlockSettings(sessionId, nodeId, signal);
        await verify();
        return readback;
      }, signal);
      check();
      return values;
    },
    async stage(patch: RuntimeSettingsObject, gesture?: symbol, terminal = false) {
      const values = structuredClone(patch);
      validatePatch(writable, values);
      check();
      return channel().write(values, async () => {
        check();
        const executionId = verifiedId ?? await verify();
        const result = await setBlockSettings(sessionId, nodeId, values, 'staged', signal, executionId);
        check();
        // A conditional receipt identifies the execution held through staging.
        // Earlier conditional servers need a fresh lookup. Never replay a POST.
        if (result.executionId === undefined) {
          await verify();
        } else if (result.executionId !== executionId) {
          obsolete = true;
          throw new DOMException('Execution changed.', 'AbortError');
        }
        if (!result.accepted || result.sessionId !== sessionId || result.block !== nodeId || result.appliedVia !== 'staged_settings') {
          throw new Error('Settings were not accepted for this block.');
        }
        return result;
      }, gesture, terminal);
    },
  };
}
