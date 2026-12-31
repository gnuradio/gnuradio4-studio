import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { packagePattern, versionPattern, entryPattern } from './extension-paths.mjs';

const prefix = '/studio-extensions/';
const packageFile = new RegExp(`^(?!builtin\\.)(${packagePattern})/(${versionPattern})/(manifest\\.json|${entryPattern})$`);
const jsonLimit = 64 * 1024;
const scriptLimit = 4 * 1024 * 1024;

async function readAsset(root, relative, limit) {
  const target = path.join(root, relative);
  if (await realpath(target) !== target) throw Error('Invalid extension path.');
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw Error('Invalid extension file.');
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read({ buffer, length: buffer.length, position: 0 });
    if (bytesRead !== stat.size) throw Error('Extension file changed.');
    return buffer.subarray(0, bytesRead);
  } finally { await file.close(); }
}

function verify(bytes, expected) {
  if (!expected || createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('Unapproved extension contents.');
}

export async function serveExtensionAsset(req, res, extensionRoot) {
  const route = req.url?.split('?')[0] ?? '';
  if (route !== prefix.slice(0, -1) && !route.startsWith(prefix)) return false;
  const relative = route.slice(prefix.length);
  const match = packageFile.exec(relative);
  const script = match?.[3].endsWith('.mjs');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return true;
  }
  if (!extensionRoot || (relative !== 'index.json' && (!match || match[1].length > 96 || match[2].length > 32))) {
    res.writeHead(404).end();
    return true;
  }

  try {
    const root = await realpath(extensionRoot);
    const bytes = await readAsset(root, relative, script ? scriptLimit : jsonLimit);
    if (match) {
      const index = JSON.parse((await readAsset(root, 'index.json', jsonLimit)).toString('utf8'));
      const versions = index.schemaVersion === 1 && Array.isArray(index.enabled) && index.enabled.length <= 64
        ? index.enabled.filter(row => row?.id === match[1]) : [];
      const files = versions.length === 1 && versions[0].version === match[2] ? versions[0].approvedFiles : undefined;
      if (script || files) verify(bytes, files?.[match[3]]);
      if (script) {
        const manifest = await readAsset(root, match[1] + '/' + match[2] + '/manifest.json', jsonLimit);
        verify(manifest, files?.['manifest.json']);
        const pkg = JSON.parse(manifest.toString('utf8'));
        const views = pkg.schemaVersion === 3 ? pkg.panels : pkg.schemaVersion === 2 ? pkg.visualizations : undefined;
        if (pkg.id !== match[1] || pkg.version !== match[2] ||
            !Array.isArray(views) || !views.some(view => view?.entry === match[3])) {
          throw Error('Module is not an approved manifest entry.');
        }
      }
    }
    res.writeHead(200, {
      'Content-Type': script ? 'text/javascript; charset=utf-8' : 'application/json; charset=utf-8',
      'Content-Length': bytes.length,
    });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(404).end();
  }
  return true;
}
