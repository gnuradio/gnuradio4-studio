import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBlockDetails } from './block-details';
import { getBlocks } from './blocksApi';

describe('getBlocks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('drops legacy UI constraints from both catalog and properties', async () => {
    const block = {
      id: 'Example', name: 'Example', parameters: [
        { name: 'ui_constraints', type: 'string', default: '' },
        { name: 'rx_gains', type: 'float64_vector', default: null },
      ],
    };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json([block]))
      .mockResolvedValueOnce(Response.json(block)));

    const [item] = await getBlocks();
    expect(item.parameters.map((parameter) => parameter.name)).toEqual(['rx_gains']);
    const details = await getBlockDetails(item.blockTypeId);
    expect(details.parameters).toHaveLength(1);
    expect(details.parameters[0]).toMatchObject({ name: 'rx_gains', defaultValue: undefined, mutable: true });
  });

  it('accepts catalog parameters with structured default values', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () =>
          JSON.stringify([
            {
              id: 'gr::studio::StudioSeriesSink',
              name: 'Studio Series Sink',
              category: 'Studio',
              parameters: [
                {
                  name: 'calibration',
                  type: 'map',
                  default: { channel: 'main', limits: [0, 1] },
                },
                {
                  name: 'values',
                  type: 'float_vector',
                  default: [1, 2, 3],
                },
              ],
            },
          ]),
      }),
    );

    await expect(getBlocks()).resolves.toEqual([
      {
        blockTypeId: 'gr::studio::StudioSeriesSink',
        displayName: 'Studio Series Sink',
        category: 'Studio',
        description: undefined,
        inputs: [],
        outputs: [],
        parameters: [
          {
            name: 'calibration',
            type: 'map',
            default: { channel: 'main', limits: [0, 1] },
          },
          {
            name: 'values',
            type: 'float_vector',
            default: [1, 2, 3],
          },
        ],
      },
    ]);
  });

  it('accepts envelope-shaped catalog responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () =>
          JSON.stringify({
            blocks: [
              {
                id: 'gr::studio::StudioPowerSpectrumSink<float32>',
                name: 'Studio Power Spectrum Sink',
              },
            ],
          }),
      }),
    );

    await expect(getBlocks()).resolves.toEqual([
      {
        blockTypeId: 'gr::studio::StudioPowerSpectrumSink<float32>',
        displayName: 'Studio Power Spectrum Sink',
        category: undefined,
        description: undefined,
        inputs: [],
        outputs: [],
        parameters: [],
      },
    ]);
  });

  it('fails loudly for invalid top-level payloads instead of treating them as an empty catalog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () =>
          JSON.stringify({
            error: {
              code: 'proxy_failed',
              message: 'upstream unavailable',
            },
          }),
      }),
    );

    await expect(getBlocks()).rejects.toMatchObject({
      message: 'Block response schema mismatch',
      code: 'PARSE',
    });
  });
});
