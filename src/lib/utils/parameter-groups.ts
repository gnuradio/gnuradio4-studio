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

  // The current catalog omits this field for ordinary settings. Unknown
  // explicit policies must never grant permission.
  return !['mutable', 'writable', 'read_write'].includes(value);
}
