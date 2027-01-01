export type StudioTransportMode = 'http_snapshot' | 'http_poll' | 'zmq_sub' | 'websocket';
export const STUDIO_HTTP_TRANSPORTS = ['http_snapshot', 'http_poll'] as const;

export type StudioBindingParameterMap = {
  transport: 'transport';
  endpoint: 'endpoint';
  pollMs?: 'poll_ms';
  updateMs?: 'update_ms';
  sampleRate?: 'sample_rate';
  channels?: 'channels';
  bufferMs?: 'buffer_ms';
  topic?: 'topic';
};

export type StreamContract = {
  transport: Exclude<StudioTransportMode, 'zmq_sub'>;
  payloadFormat: string;
  wire: 'json' | 'binary' | 'text';
};

// The stream ID defaults to parameters.name. An explicit stream_id
// remains a normal graph parameter, including expressions.
export type ProducerStream = { contracts: StreamContract[] };

const seriesTypes = ['float32', 'complex64', 'complex<float32>', 'std::complex<float32>'];
const floatTypes = ['float32', 'float'];
const http = STUDIO_HTTP_TRANSPORTS;
const live = ['http_poll', 'websocket'] as const;
const all = [...http, 'websocket'] as const;
const cadence = { updateMs: 'update_ms' } as const;

function producer(
  name: string, types: string[], payloadFormat: string,
  transports: readonly StreamContract['transport'][],
  parameters: Partial<StudioBindingParameterMap>, binarySocket = false,
) {
  const contracts = transports.map((transport): StreamContract => ({
    transport, payloadFormat, wire: binarySocket && transport === 'websocket' ? 'binary' : 'json',
  }));
  return {
    blockTypes: types.map((type) => `gr::studio::${name}<${type}>`),
    parameters: { transport: 'transport', endpoint: 'endpoint', topic: 'topic', ...parameters } as StudioBindingParameterMap,
    contracts,
  };
}

export const producers = {
  series: producer('StudioSeriesSink', seriesTypes, 'series-window-json-v1', all, cadence),
  xy: producer('Studio2DSeriesSink', seriesTypes, 'series2d-xy-json-v1', all, cadence),
  scalar: producer('StudioScalarSink', floatTypes, 'scalar-status-json-v1', live, { ...cadence, channels: 'channels' }),
  status: producer('StudioStatusSink', floatTypes, 'scalar-status-json-v1', live, { ...cadence, channels: 'channels' }),
  dataset: producer('StudioDataSetSink', ['float32', 'float64', 'float', 'double'], 'dataset-xy-json-v1', http, { pollMs: 'poll_ms' }),
  spectrum: producer('StudioPowerSpectrumSink', seriesTypes, 'dataset-xy-json-v1', live, { ...cadence, sampleRate: 'sample_rate' }, true),
  waterfall: producer('StudioWaterfallSink', seriesTypes, 'waterfall-spectrum-json-v1', live, { ...cadence, sampleRate: 'sample_rate' }),
  audio: producer('StudioAudioSink', floatTypes, 'audio-float32-binary-v1', ['websocket'],
    { sampleRate: 'sample_rate', channels: 'channels', bufferMs: 'buffer_ms' }, true),
  image: producer('StudioImageSink', ['uint8', 'uint8_t', 'std::uint8_t'], 'image-frame-json-v1', http,
    { pollMs: 'poll_ms', channels: 'channels' }),
};

export const binaryWaterfall: StreamContract = {
  transport: 'websocket', payloadFormat: 'waterfall-spectrum-binary-v1', wire: 'binary',
};

export const rowWaterfall: StreamContract = {
  transport: 'websocket', payloadFormat: 'waterfall-rows-binary-v1', wire: 'binary',
};

// Only registered waterfall IDs participate in the native size calculation.
export function waterfallColumns(blockTypeId: string, fftSize: number) {
  if (blockTypeId === 'gr::studio::StudioWaterfallSink<float32>') return Math.max(1, Math.floor(fftSize / 2));
  if (producerKind(blockTypeId) === 'waterfall') return fftSize;
  throw Error(`Unknown waterfall producer: ${blockTypeId}`);
}

// Alternatives are capabilities. A saved node chooses just one tuple per transport.
export function supportedContracts(kind: ProducerKind) {
  const defaults = producers[kind].contracts;
  return kind === 'waterfall' ? [...defaults, binaryWaterfall, rowWaterfall] : defaults;
}

export type ProducerKind = keyof typeof producers;
const byType = new Map<string, ProducerKind>();
for (const kind of Object.keys(producers) as ProducerKind[]) {
  for (const id of producers[kind].blockTypes) byType.set(id, kind);
}

export function producerKind(blockTypeId: string) {
  return byType.get(blockTypeId);
}

export function defaultStream(blockTypeId: string): ProducerStream | undefined {
  const kind = producerKind(blockTypeId);
  return kind && { contracts: producers[kind].contracts.map(contract => ({ ...contract })) };
}

export function hidesProducerParameter(blockTypeId: string, name: string) {
  const kind = producerKind(blockTypeId);
  if (!kind) return false;
  if (kind === 'waterfall' && ['binary_snapshot', 'incremental_rows'].includes(name)) return true;
  if (kind === 'spectrum' && ['persistence', 'phosphor_intensity', 'phosphor_decay_ms'].includes(name)) return true;
  if (name === 'topic') return true;
  if (kind === 'waterfall' && ['x_min', 'x_max', 'y_min', 'y_max', 'x_label', 'y_label', 'series_labels'].includes(name)) return true;
  return kind !== 'image' && kind !== 'dataset' && name === 'endpoint';
}
