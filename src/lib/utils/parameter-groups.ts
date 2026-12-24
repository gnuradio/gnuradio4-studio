const ADVANCED_PARAMETER_NAMES = new Set([
  'name',
  'compute_domain',
  'unique_name',
  'input_chunk_size',
  'output_chunk_size',
  'stride',
  'disconnect_on_done',
]);

export function isAdvancedParameterName(name: string): boolean {
  return ADVANCED_PARAMETER_NAMES.has(name.trim().toLowerCase());
}

export function isAdvancedParameter({ name }: { name: string }): boolean {
  return isAdvancedParameterName(name);
}

export function isReadOnlyRuntimeMutability(runtimeMutability: string | undefined): boolean {
  const value = runtimeMutability?.trim().toLowerCase();
  if (!value) {
    return false;
  }

  // Be resilient to naming drift between control-plane implementations.
  return (
    value === 'immutable' ||
    value === 'readonly' ||
    value === 'read_only' ||
    value === 'const' ||
    value === 'constant' ||
    value === 'fixed'
  );
}
