import { isCollectionParameter, type BlockParameterMeta } from '../../lib/api/block-details';

export function hasValueConstraints(parameter: BlockParameterMeta): boolean {
  return parameter.minimum !== undefined || parameter.maximum !== undefined || parameter.oneOf !== undefined;
}

export function isWideInteger(parameter?: BlockParameterMeta): boolean {
  return /^u?int64$/.test(parameter?.declaredType ?? parameter?.valueType ?? '') ||
    typeof parameter?.minimum === 'string' || typeof parameter?.maximum === 'string';
}

export function parameterChoices(parameter: BlockParameterMeta): readonly string[] | undefined {
  const options = parameter.enumChoices;
  // The full enum describes the type. Only a subset may be legal for this setting.
  const choices = parameter.oneOf?.map(String) ?? options;
  return choices?.filter(choice => (!options || options.includes(choice)) && !numericConstraintError(parameter, choice));
}

// Match the option for display and validation without rewriting the authored text.
export function matchingParameterChoice(
  parameter: BlockParameterMeta | undefined, choices: readonly string[], raw: string,
): string | undefined {
  if (choices.includes(raw)) return raw;
  if (!parameter?.oneOf || parameter.valueKind === 'enum' || parameter.enumChoices) return;
  const type = parameter.declaredType ?? parameter.valueType ?? '';
  const text = raw.trim();
  if (/^u?int(8|16|32|64)?$/.test(type) && /^[+-]?\d+$/.test(text)) {
    const value = BigInt(text);
    return choices.find(choice => /^[+-]?\d+$/.test(choice) && BigInt(choice) === value);
  }
  if (!/^float(32|64)?$/.test(type) || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return;
  const atPrecision = (input: string) => type === 'float32' ? Math.fround(Number(input)) : Number(input);
  const value = atPrecision(text);
  if (Number.isFinite(value)) return choices.find(choice => atPrecision(choice) === value);
}

function boundsText(parameter: BlockParameterMeta): string {
  const { minimum, maximum, minimumExcluded, maximumExcluded } = parameter;
  return [
    minimum !== undefined && `${minimumExcluded ? '>' : '≥'} ${minimum}`,
    maximum !== undefined && `${maximumExcluded ? '<' : '≤'} ${maximum}`,
  ].filter(Boolean).join(' and ');
}

export function parameterHint(parameter: BlockParameterMeta, choices = parameterChoices(parameter)): string {
  const allowed = choices?.length ? `Allowed values: ${choices.join(', ')}` : undefined;
  const narrowed = choices && parameter.oneOf && choices.length !== parameter.oneOf.length;
  const limits = !narrowed && parameter.limits;
  return [parameter.unit, parameter.description, limits || allowed, !limits && boundsText(parameter)]
    .filter(Boolean).join(' · ');
}

export function numericConstraintError(parameter: BlockParameterMeta, raw: string): string | undefined {
  if (isCollectionParameter(parameter)) return;
  const { minimum, maximum, minimumExcluded, maximumExcluded } = parameter;
  const type = parameter.declaredType ?? parameter.valueType;
  const integer = /^u?int(8|16|32|64)?$/.test(type ?? '') || isWideInteger(parameter);
  const width = type?.match(/^(u?)int(8|16|32|64)$/);
  if (!width && !hasValueConstraints(parameter)) return;
  if (minimum === undefined && maximum === undefined && !integer && !/^float(32|64)?$/.test(type ?? '')) return;

  const text = raw.trim();
  if (integer && !/^[+-]?\d+$/.test(text)) return 'must be a whole number.';
  if (width) {
    const bits = Number(width[2]);
    const value = BigInt(text);
    const narrowed = width[1] ? BigInt.asUintN(bits, value) : BigInt.asIntN(bits, value);
    if (narrowed !== value) return `must fit in ${type}.`;
  }
  // Compare decimal integer strings without converting through a JS number.
  const parse = (value: string | number) => {
    if (integer) return typeof value === 'number' ? value : BigInt(value);
    return type === 'float32' ? Math.fround(Number(value)) : Number(value);
  };
  const value = parse(text);
  if (!text || (typeof value === 'number' && !Number.isFinite(value))) return 'must be a finite number.';
  if (integer && type?.startsWith('uint') && value < 0) return 'must be nonnegative.';
  if (minimum !== undefined && (minimumExcluded ? value <= parse(minimum) : value < parse(minimum)))
    return `must be ${minimumExcluded ? 'greater than' : 'at least'} ${minimum}.`;
  if (maximum !== undefined && (maximumExcluded ? value >= parse(maximum) : value > parse(maximum)))
    return `must be ${maximumExcluded ? 'less than' : 'at most'} ${maximum}.`;
}
