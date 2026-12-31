const MIB = 1024 * 1024;
const WATERFALL_JSON = 'waterfall-spectrum-json-v1';
export const MAX_FRAME_MIB = 16;
export const MAX_FRAME_BYTES = MAX_FRAME_MIB * MIB;

export function snapshotByteLimit(format: string, json: boolean) {
  if (json && format === WATERFALL_JSON && import.meta.env.VITE_STUDIO_WATERFALL_JSON_MAX_MIB === '32') {
    return 32 * MIB;
  }
  return MAX_FRAME_BYTES;
}

export class SnapshotSizeError extends Error {
  constructor(format: string, limit: number) {
    super(format === WATERFALL_JSON
      ? `Waterfall JSON exceeds the ${limit / MIB} MiB snapshot limit. Shorten time_span or select binary WebSocket in Layout Editor if the frame fits in ${MAX_FRAME_MIB} MiB.`
      : `Snapshot exceeds ${limit / MIB} MiB.`);
  }
}
