// Runtime HTTP is data. The shared frontend origin must never serve it
// with a document or script MIME type.
export function runtimeContentType(type) {
  if (typeof type === 'string' && /^(?:application\/(?:json|octet-stream)|text\/plain)(?:\s*;|$)/i.test(type.trim())) {
    return type.trim();
  }
  return 'application/octet-stream';
}
