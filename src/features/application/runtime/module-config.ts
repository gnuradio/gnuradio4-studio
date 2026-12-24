import type { Json, Values } from '../../../../sdk/index';

function copyJson(value: unknown, depth: number, budget: { remaining: number }): Json {
  if (depth > 16 || --budget.remaining < 0) throw Error('Panel configuration exceeds structural limits.');
  if (value === null || typeof value === 'boolean' ||
      typeof value === 'number' && Number.isFinite(value)) return value as Json;
  if (typeof value === 'string' && value.length <= 16384) return value;
  if (Array.isArray(value)) return Object.freeze(Array.from(value, item => copyJson(item, depth + 1, budget)));
  if (typeof value !== 'object' || value === null ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('Expected JSON panel configuration.');
  const entries = Object.entries(value).map(([key, next]) => {
    if (key.length > 256 || ['__proto__', 'constructor', 'prototype'].includes(key)) throw Error('Invalid configuration key.');
    return [key, copyJson(next, depth + 1, budget)] as const;
  });
  return Object.freeze(Object.fromEntries(entries));
}

export function validateModuleConfig(value: unknown): Values {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw Error('Panel configuration must be a JSON object.');
  const copy = copyJson(value, 0, { remaining: 2048 }) as Values;
  if (new TextEncoder().encode(JSON.stringify(copy)).length > 16384) throw Error('Panel configuration exceeds 16 KiB.');
  return copy;
}
