import type { VisualizationModule } from '../../../../sdk/index';

export async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

const maximum = 4 * 1024 * 1024;
const modules = new Map<string, Promise<VisualizationModule>>();

export function validateModule(value: unknown): VisualizationModule {
  if (!value || typeof value !== 'object' || !('mount' in value) || typeof value.mount !== 'function' ||
      ('migrateConfig' in value && typeof value.migrateConfig !== 'function')) {
    throw Error('Expected a mount export and optional migrateConfig function.');
  }
  return value as VisualizationModule;
}

async function fetchApprovedBytes(url: string, digest: string, signal: AbortSignal) {
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
  if (!response.ok || !/^(?:text|application)\/javascript\s*(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
    throw Error('Approved module is missing or has an unsupported content type.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('Missing module body.');
  const bytes = new Uint8Array(maximum);
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (length + part.value.length > maximum) throw Error('Module exceeds 4 MiB.');
      bytes.set(part.value, length);
      length += part.value.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  const approved = bytes.subarray(0, length);
  if (await sha256(approved) !== digest) throw Error('Module contents differ from the approved inventory.');
  // Import the exact verified bytes. Importing the original URL would make a
  // second request and could execute a different response.
  return async () => {
    const local = URL.createObjectURL(new Blob([approved], { type: 'text/javascript' }));
    try { return validateModule(await import(/* @vite-ignore */ local)); }
    finally { URL.revokeObjectURL(local); }
  };
}

// Concurrent panels using the same approval share one bounded download.
// The last departing panel cancels it, even during StrictMode remounts.
const pending = new Map<string, {
  controller: AbortController;
  users: number;
  bytes: ReturnType<typeof fetchApprovedBytes>;
}>();

export async function loadVerifiedModule(url: string, digest: string, signal: AbortSignal) {
  const key = JSON.stringify([url, digest]);
  signal.throwIfAborted();
  const existing = modules.get(key);
  if (existing) return existing;
  let request = pending.get(key);
  if (!request) {
    const controller = new AbortController();
    request = { controller, users: 0, bytes: fetchApprovedBytes(url, digest, controller.signal) };
    pending.set(key, request);
  }
  request.users++;
  const release = () => {
    if (--request.users === 0) {
      pending.delete(key);
      request.controller.abort();
    }
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    const evaluate = await request.bytes;
    signal.throwIfAborted();
    const raced = modules.get(key);
    if (raced) return raced;
    const instance = evaluate();
    modules.set(key, instance);
    return instance;
  } finally {
    signal.removeEventListener('abort', release);
    if (!signal.aborted) release();
  }
}
