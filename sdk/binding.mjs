// SPDX-License-Identifier: MIT
// Only call after structural validation. Unknown block IDs require native reflection.
export function bindingProblem(manifest, binding, published) {
  const name = manifest.id + '/' + binding.id;
  if (manifest.bindings.filter(b => b?.id === binding.id).length !== 1)
    return name + ' has a duplicate binding ID.';
  if (new Set(binding.contracts.map(c => c.transport)).size !== binding.contracts.length)
    return name + ' must choose one contract per transport.';
  if (manifest.schemaVersion === 1)
    return published ? name + ' cannot remap a Studio producer.' : undefined;
  if (manifest.visualizations.filter(v => v.id === binding.visualization).length !== 1)
    return name + ' requires one visualization named ' + binding.visualization + '.';
  const tuple = c => [c.transport, c.wire, c.payloadFormat].join(' / ');
  for (const contract of binding.contracts) {
    if (published && !published.some(c => tuple(c) === tuple(contract)))
      return 'Unsupported Studio producer contract for ' + name + ' (' + tuple(contract) +
        '). Expected ' + (published.map(tuple).join(' or ') || 'a snapshot producer, audio is ordered') + '.';
  }
}
