import { describe, expect, it } from 'vitest';
import { mapBlockDetailsDto } from '../../../lib/api/block-details';
import {
  buildBlockCardSummary,
  toCanonicalBlockDisplayName,
  toDisambiguatedShortBlockName,
  toShortBlockName,
} from './presentation';

describe('graph node short-name presentation', () => {
  it('keeps short names without template disambiguation', () => {
    expect(toShortBlockName('Abs<float32>', 'gr::math::Abs<float32>')).toBe('Abs');
    expect(toDisambiguatedShortBlockName('Abs', 'gr::math::Abs')).toBe('Abs');
  });

  it('prefers canonical casing from block type when names are case-insensitive matches', () => {
    expect(
      toShortBlockName('studioseriessink<float32>', 'gr::studio::StudioSeriesSink<float32>'),
    ).toBe('StudioSeriesSink');
  });

  it('canonicalizes display names when they only differ by case from type-derived name', () => {
    expect(
      toCanonicalBlockDisplayName(
        'studioseriessink<complex<float32>>',
        'gr::studio::StudioSeriesSink<complex<float32>>',
      ),
    ).toBe('StudioSeriesSink');
    expect(toCanonicalBlockDisplayName('booger', 'gr::studio::StudioSeriesSink<float32>')).toBe(
      'StudioSeriesSink',
    );
  });

  it('falls back to the reflected block type when the display name collapses to a type fragment', () => {
    expect(
      toShortBlockName('complex<float32>>', 'gr::io::SigmfSource<complex<float32>>'),
    ).toBe('SigmfSource');
    expect(
      toDisambiguatedShortBlockName('complex<float32>>', 'gr::io::SigmfSource<complex<float32>>'),
    ).toBe('SigmfSource');
  });


  it('preserves namespaces inside template arguments', () => {
    expect(
      toShortBlockName(
        'whatever',
        'gr::blocks::math::Rotator<std::complex<float32>>',
      ),
    ).toBe('Rotator');
  });

  it('adds template suffix for disambiguation when available', () => {
    expect(toDisambiguatedShortBlockName('Abs<float32>', 'gr::math::Abs<float32>')).toBe(
      'Abs',
    );
    expect(
      toDisambiguatedShortBlockName('Abs', 'gr::math::Abs<complex<float32>>'),
    ).toBe('Abs');
    expect(
      toDisambiguatedShortBlockName(
        'complex<float32>>',
        'gr::studio::StudioPowerSpectrumSink<complex<float32>>',
      ),
    ).toBe('StudioPowerSpectrumSink');
  });

  it('shows editable settings on the canvas and groups framework settings locally', () => {
    const details = mapBlockDetailsDto({
      id: 'example', name: 'Example',
      parameters: [
        { name: 'attack_s' },
        { name: 'gain' },
        { name: 'sample_rate' },
        { name: 'compute_domain' },
        { name: 'status', runtime_mutability: 'read_only' },
      ],
    });
    const summary = buildBlockCardSummary({ ...details, parameters: {} }, details);
    expect(summary.parameterRows.map(row => row.name)).toEqual(['attack_s', 'gain', 'sample_rate']);
    expect(summary.parameterOverflowCount).toBe(0);
  });

  it('hides managed endpoint parameters from graph-node summary chips', () => {
    const summary = buildBlockCardSummary(
      {
        displayName: 'StudioSeriesSink<float32>',
        blockTypeId: 'gr::studio::StudioSeriesSink<float32>',
        parameters: {
          transport: { value: 'http_poll', bindingKind: 'literal' },
          endpoint: { value: 'http://127.0.0.1:18080/snapshot', bindingKind: 'literal' },
          n_inputs: { value: '1', bindingKind: 'literal' },
        },
      },
      undefined,
    );

    expect(summary.parameterRows).toEqual([
      { name: 'transport', value: 'http_poll' },
      { name: 'n_inputs', value: '1' },
    ]);
    expect(summary.parameterRows.some((row) => row.name === 'endpoint')).toBe(false);
  });

  it('hides endpoint parameters from graph-node summary chips for descriptor-managed families', () => {
    const summary = buildBlockCardSummary(
      {
        displayName: 'StudioWaterfallSink<float32>',
        blockTypeId: 'gr::studio::StudioWaterfallSink<float32>',
        parameters: {
          transport: { value: 'http_poll', bindingKind: 'literal' },
          endpoint: { value: 'http://127.0.0.1:18087/snapshot', bindingKind: 'literal' },
        },
      },
      undefined,
    );

    expect(summary.parameterRows).toEqual([{ name: 'transport', value: 'http_poll' }]);
    expect(summary.parameterRows.some((row) => row.name === 'endpoint')).toBe(false);
  });
});
