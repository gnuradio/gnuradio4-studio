import type { PlotSeriesFrame } from '../model/types';
import { decodeSpectrum, spectrumAxis } from '../../../../../sdk/plotting/data';

type PowerSpectrumWebSocketFrame = Omit<ReturnType<typeof decodeSpectrum>, 'signalUnit'>;

// One entry per subscription. Old frames can still reference their original axis.
export function createSpectrumAxisCache() {
  let cached: { centerHz: number; spanHz: number; axis: Float64Array } | undefined;
  return (frame: PowerSpectrumWebSocketFrame) => {
    const { centerHz, spanHz, bins } = frame;
    if (!cached || cached.centerHz !== centerHz || cached.spanHz !== spanHz || cached.axis.length !== bins) {
      cached = { centerHz, spanHz, axis: spectrumAxis(frame) };
    }
    return cached.axis;
  };
}

export function mapPowerSpectrumWebSocketFrameToSeriesFrame(
  frame: PowerSpectrumWebSocketFrame,
  label?: string,
  axis = spectrumAxis(frame),
): PlotSeriesFrame {
  return {
    id: 'power-spectrum',
    label: label?.trim() || 'Power Spectrum',
    x: axis,
    y: frame.y,
  };
}
