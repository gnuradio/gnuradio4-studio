import { producers } from '../../graph-editor/runtime/producer-contracts';
import { isCollectionParameter, type BlockDetails } from '../../../lib/api/block-details';

export const spectrumContracts = producers.spectrum.contracts.map(contract => ({
  ...contract,
  decoderId: contract.wire === 'binary' ? 'spectrum-binary-v1' : 'dataset-xy-json-v1',
}));

export const publishedVisualizations = {
  'builtin.spectrum': { title: 'Spectrum', kind: 'series2d' },
  'builtin.phosphor': { title: 'Persistence spectrum', kind: 'histogram' },
} as const;

export const spectrumFields = {
  phosphorIntensity: { option: 'phosphor_intensity', type: 'number' },
  phosphorDecayMs: { option: 'phosphor_decay_ms', type: 'number' },
  autoscale: { option: 'autoscale', type: 'boolean' },
  powerMinDb: { option: 'y_min', type: 'number' },
  powerMaxDb: { option: 'y_max', type: 'number' },
} as const;

export type SpectrumOptions = Partial<Record<keyof typeof spectrumFields, { parameter?: string; default?: number | boolean }>>;

export function mappingProblem(details: BlockDetails | undefined, typeId: string, options: SpectrumOptions) {
  if (details?.blockTypeId !== typeId) return 'Native block metadata is unavailable.';
  const fields = new Map(details.parameters.map(field => [field.name, field]));
  for (const name of ['endpoint', 'transport']) {
    const field = fields.get(name);
    if (!field?.mutable || field.readOnly || isCollectionParameter(field) ||
        (name === 'endpoint' ? !/string/i.test(field.valueType ?? '') :
          field.valueKind !== 'enum' && !/string/i.test(field.valueType ?? ''))) {
      return 'Expected a writable reflected ' + name + ' parameter.';
    }
  }
  for (const key of Object.keys(spectrumFields) as (keyof SpectrumOptions)[]) {
    const mapping = options[key];
    if (!mapping?.parameter) continue;
    const field = fields.get(mapping.parameter);
    const type = field?.valueType ?? '';
    if (!field || field.valueKind === 'enum' || isCollectionParameter(field) ||
        !(spectrumFields[key].type === 'number'
          ? /^(?:std::)?(?:u?int|float|double|short|long|size_t)/i.test(type)
          : /^bool(?:ean)?$/i.test(type))) {
      return 'Invalid reflected parameter mapping for ' + key + '.';
    }
  }
}

export function spectrumPlotParameters(options: SpectrumOptions, values: Readonly<Record<string, string | number | boolean | null>>) {
  return Object.fromEntries((Object.keys(spectrumFields) as (keyof SpectrumOptions)[]).flatMap(key => {
    const mapping = options[key];
    if (!mapping) return [];
    const raw = mapping.parameter ? values[mapping.parameter] : undefined;
    const value = spectrumFields[key].type === 'number'
      ? (typeof raw === 'number' || typeof raw === 'string' && raw.trim() ? Number(raw) : NaN)
      : (typeof raw === 'boolean' ? raw : raw === 'true' ? true : raw === 'false' ? false : undefined);
    const resolved = typeof value === 'number' && !Number.isFinite(value) ? mapping.default : value ?? mapping.default;
    return resolved === undefined ? [] : [[spectrumFields[key].option, resolved]];
  }));
}
