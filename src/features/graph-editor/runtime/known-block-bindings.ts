import { producers, type StudioBindingParameterMap, type StudioTransportMode } from './producer-contracts';
export { STUDIO_HTTP_TRANSPORTS, type StudioBindingParameterMap, type StudioTransportMode } from './producer-contracts';

export type StudioBindingFamily = 'series' | 'series2d' | 'histogram' | 'waterfall' | 'audio' | 'image' | 'scalar' | 'status';

export type StudioKnownBlockBinding = {
  blockTypeId: string;
  family: StudioBindingFamily;
  supportedTransports: readonly StudioTransportMode[];
  parameters: StudioBindingParameterMap;
  payloadFormat: string;
  notes?: string;
};

export type StudioBindingResolution =
  | {
      ok: true;
      transport: StudioTransportMode;
      endpoint: string;
      topic?: string;
      updateMs?: number;
      sampleRate?: number;
      channels?: number;
      bufferMs?: number;
    }
  | {
      ok: false;
      reason: string;
    };

export type StudioBindingStatus = 'unsupported' | 'unconfigured' | 'configured' | 'invalid';

export type StudioBindingView = {
  status: StudioBindingStatus;
  blockTypeId: string;
  family?: StudioBindingFamily;
  streamId?: string;
  payloadFormat?: string;
  transport?: string;
  endpoint?: string;
  updateMs?: number;
  sampleRate?: number;
  channels?: number;
  bufferMs?: number;
  topic?: string;
  reason?: string;
};

function parseSampleRate(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseInteger(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function normalizeString(value: string | undefined): string {
  return (value ?? '').trim();
}

function isSupportedTransport(value: string): value is StudioTransportMode {
  return value === 'http_snapshot' || value === 'http_poll' || value === 'zmq_sub' || value === 'websocket';
}

// Compatibility projection for the existing property and connection adapters.
// Panel selection is handled by the visualization registry.
export const STUDIO_KNOWN_BLOCK_BINDINGS: readonly StudioKnownBlockBinding[] =
  Object.entries(producers).flatMap(([kind, producer]) =>
    producer.blockTypes.map((blockTypeId) => ({
      blockTypeId,
      family: (['spectrum', 'dataset', 'xy'].includes(kind) ? 'series2d' : kind) as StudioBindingFamily,
      parameters: producer.parameters,
      supportedTransports: producer.contracts.map(contract => contract.transport),
      payloadFormat: producer.contracts[0].payloadFormat,
    })));

export const STUDIO_KNOWN_BLOCK_BINDINGS_BY_ID = new Map<string, StudioKnownBlockBinding>(
  STUDIO_KNOWN_BLOCK_BINDINGS.map((binding) => [binding.blockTypeId, binding]),
);

export function lookupStudioKnownBlockBinding(blockTypeId: string): StudioKnownBlockBinding | null {
  return STUDIO_KNOWN_BLOCK_BINDINGS_BY_ID.get(blockTypeId) ?? null;
}

export function resolveStudioBindingFromParameters(
  binding: StudioKnownBlockBinding,
  parameterValues: Record<string, string>,
): StudioBindingResolution {
  const transportRaw = normalizeString(parameterValues[binding.parameters.transport]);
  if (!transportRaw) {
    return {
      ok: false,
      reason: 'Missing required transport parameter.',
    };
  }

  if (!isSupportedTransport(transportRaw)) {
    return {
      ok: false,
      reason: `Unsupported transport mode: ${transportRaw}`,
    };
  }

  if (!binding.supportedTransports.includes(transportRaw)) {
    return {
      ok: false,
      reason: `Transport ${transportRaw} is not allowed for ${binding.blockTypeId}.`,
    };
  }

  const endpoint = normalizeString(parameterValues[binding.parameters.endpoint]);
  if (!endpoint) {
    return {
      ok: false,
      reason: 'Missing required endpoint parameter.',
    };
  }

  const cadenceParameter = binding.parameters.updateMs ?? binding.parameters.pollMs;
  const updateMs = cadenceParameter
    ? parseInteger(parameterValues[cadenceParameter])
    : undefined;
  const sampleRate = binding.parameters.sampleRate
    ? parseSampleRate(parameterValues[binding.parameters.sampleRate])
    : undefined;
  const channels = binding.parameters.channels
    ? parseInteger(parameterValues[binding.parameters.channels])
    : undefined;
  const bufferMs = binding.parameters.bufferMs
    ? parseInteger(parameterValues[binding.parameters.bufferMs])
    : undefined;
  const topic = binding.parameters.topic
    ? normalizeString(parameterValues[binding.parameters.topic]) || undefined
    : undefined;

  return {
    ok: true,
    transport: transportRaw,
    endpoint,
    topic,
    updateMs,
    sampleRate,
    channels,
    bufferMs,
  };
}

export function buildStudioBindingView(
  blockTypeId: string,
  parameterValues: Record<string, string>,
): StudioBindingView {
  const binding = lookupStudioKnownBlockBinding(blockTypeId);
  if (!binding) {
    return {
      status: 'unsupported',
      blockTypeId,
      reason: 'Block type is not in the Studio known-block registry.',
    };
  }

  const transportRaw = normalizeString(parameterValues[binding.parameters.transport]);
  const endpointRaw = normalizeString(parameterValues[binding.parameters.endpoint]);
  if (!transportRaw || !endpointRaw) {
    return {
      status: 'unconfigured',
      blockTypeId,
      family: binding.family,
      payloadFormat: binding.payloadFormat,
      transport: transportRaw || undefined,
      endpoint: endpointRaw || undefined,
      reason: 'Set both transport and endpoint parameters.',
    };
  }

  const resolved = resolveStudioBindingFromParameters(binding, parameterValues);
  if (!resolved.ok) {
    return {
      status: 'invalid',
      blockTypeId,
      family: binding.family,
      payloadFormat: binding.payloadFormat,
      transport: transportRaw,
      endpoint: endpointRaw,
      reason: resolved.reason,
    };
  }

  return {
    status: 'configured',
    blockTypeId,
    family: binding.family,
    payloadFormat: binding.payloadFormat,
    transport: resolved.transport,
    endpoint: resolved.endpoint,
    updateMs: resolved.updateMs,
    sampleRate: resolved.sampleRate,
    channels: resolved.channels,
    bufferMs: resolved.bufferMs,
    topic: resolved.topic,
  };
}
