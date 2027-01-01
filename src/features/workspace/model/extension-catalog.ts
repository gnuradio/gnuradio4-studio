import { bindingProblem } from '../../../../sdk/binding.mjs';
import { z } from 'zod';
import { extensionManifest } from '../../../../sdk/extension-manifest';
import { installPanelExtensions, type ExtensionDefinition } from './panel-extensions';
import { producerKind, producers, supportedContracts, binaryWaterfall } from '../../graph-editor/runtime/producer-contracts';
import { publishedVisualizations, spectrumContracts } from './declarative-contracts';
import { sha256 } from '../../application/runtime/verified-module';
import { installDeclarativeAssociations } from './visualization-registry';

const packageId = z.string().max(96).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/)
  .refine(id => !id.startsWith('builtin.'));
const entryName = z.string().regex(/^[A-Za-z0-9_-]{1,80}\.mjs$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.string().max(32).regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const identity = z.object({ id: packageId, version }).strict();
const approvedIdentity = identity.extend({
  approvedFiles: z.record(z.string(), digest).refine(files =>
    Object.keys(files).length <= 17 && Object.keys(files).every(file => file === 'manifest.json' || entryName.safeParse(file).success)
    && Object.prototype.hasOwnProperty.call(files, 'manifest.json')).optional(),
}).strict();
const indexSchema = z.object({ schemaVersion: z.literal(1), enabled: z.array(z.unknown()).max(64) }).strict();
const name = z.string().max(96).regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const numeric = z.object({ parameter: name.optional(), default: z.number().finite().optional() }).strict()
  .refine(row => row.parameter !== undefined || row.default !== undefined);
const boolean = z.object({ parameter: name.optional(), default: z.boolean().optional() }).strict()
  .refine(row => row.parameter !== undefined || row.default !== undefined);
const binding = z.object({
  id: z.string().max(64).regex(/^[a-z][a-z0-9-]*$/),
  blockType: z.string().min(1).max(256).refine(s => s.trim() === s && !/[\u0000-\u001f]/.test(s)),
  visualization: z.enum(['builtin.spectrum', 'builtin.phosphor']),
  title: z.string().trim().min(1).max(100).optional(),
  contracts: z.array(z.object({
    transport: z.enum(['http_poll', 'websocket']),
    payloadFormat: z.string(),
    wire: z.enum(['json', 'binary']),
    decoderId: z.string(),
  }).strict()).min(1).max(2),
  parameters: z.object({
    phosphorIntensity: numeric, phosphorDecayMs: numeric, autoscale: boolean,
    powerMinDb: numeric, powerMaxDb: numeric,
  }).partial().strict().default({}),
}).strict();

const manifestSchema = identity.extend({
  schemaVersion: z.literal(1),
  studioApi: z.object({ major: z.literal(1), minMinor: z.literal(0) }).strict(),
  bindings: z.array(z.unknown()).min(1).max(64),
}).strict();

const localId = z.string().max(64).regex(/^[a-z][a-z0-9-]*$/);
const customView = z.object({
  id: localId, title: z.string().trim().min(1).max(100), entry: entryName,
  configVersion: z.number().int().positive().max(65535),
}).strict();
const settings = z.object({
  read: z.array(name).max(64).default([]), write: z.array(name).max(64).default([]),
}).strict().default({});
const snapshotFormats = new Set(Object.entries(producers).flatMap(([kind, producer]) =>
  kind === 'audio' ? [] : producer.contracts.map(contract => contract.payloadFormat)));
snapshotFormats.add(binaryWaterfall.payloadFormat);
const customFormat = /^[a-z][a-z0-9.-]*\.v[1-9][0-9]*$/;
const customBinding = z.object({
  id: localId,
  blockType: binding.shape.blockType,
  visualization: localId,
  contracts: z.array(z.object({
    transport: z.enum(['http_snapshot', 'http_poll', 'websocket']),
    wire: z.enum(['json', 'binary', 'text']),
    payloadFormat: z.string().max(128).refine(format => snapshotFormats.has(format) || customFormat.test(format)),
  }).strict()).min(1).max(3),
  settings,
}).strict();
const executableManifest = identity.extend({
  schemaVersion: z.literal(2),
  studioApi: z.object({ major: z.literal(1), minMinor: z.literal(1) }).strict(),
  visualizations: z.array(customView).min(1).max(16),
  bindings: z.array(z.unknown()).min(1).max(64),
}).strict();
type Association = Parameters<typeof installDeclarativeAssociations>[0][number];

function registerCustom(
  manifest: z.infer<typeof executableManifest>, packageUrl: URL, files: Record<string, string>,
  associations: Association[], errors: string[],
) {
  for (const raw of manifest.bindings) {
    const parsed = customBinding.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const name = raw && typeof raw === 'object' && 'id' in raw ? String(raw.id) : '?';
      errors.push(manifest.id + '/' + name + ' invalid ' + issue.path.join('.') + ' · ' + issue.message);
      continue;
    }
    const data = parsed.data;
    const bindingId = manifest.id + '/' + data.id;
    const kind = producerKind(data.blockType);
    const problem = bindingProblem(manifest, data, kind === 'audio' ? [] : kind && supportedContracts(kind));
    const view = manifest.visualizations.find(v => v.id === data.visualization);
    if (problem || !view || !files[view.entry]) {
      errors.push(problem ?? 'Entry approval required for ' + bindingId + '. Review, approve and reload.');
      continue;
    }
    associations.push({
      blockType: data.blockType,
      view: {
        bindingId, visualizationId: manifest.id + '/' + view.id, title: view.title,
        rendererId: 'module', kind: 'visualization', contracts: data.contracts,
        module: {
          url: new URL(view.entry, packageUrl).href, sha256: files[view.entry], configVersion: view.configVersion,
          read: data.settings.read, write: data.settings.write,
        },
      },
    });
  }
}

const indexName = 'studio-extensions/index.json';
const limit = 64 * 1024;

async function fetchJson(url: URL, fetcher: typeof fetch, expectedHash?: string) {
  const response = await fetcher(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (response.status === 404) return undefined;
  if (!response.ok || !/^application\/json\s*(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
    throw Error('Expected an extension JSON file.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('Missing extension body.');
  const buffer = new Uint8Array(limit);
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (bytes + next.value.byteLength > limit) throw Error('Extension JSON exceeds 64 KiB.');
      buffer.set(next.value, bytes);
      bytes += next.value.byteLength;
    }
    const content = buffer.subarray(0, bytes);
    if (expectedHash && await sha256(content) !== expectedHash) throw Error('Manifest changed. Review, reapprove and reload.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content)) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function loadExtensionCatalog(base: URL, fetcher = fetch) {
  const errors: string[] = [];
  const panels: ExtensionDefinition[] = [];
  const associations: Array<Parameters<typeof installDeclarativeAssociations>[0][number]> = [];
  const url = new URL(indexName, base);
  // The caller supplies the frontend document directory. Catalog content
  // cannot supply or redirect a URL.
  try {
    const json = await fetchJson(url, fetcher);
    if (json === undefined) return { panels, associations, errors };
    const index = indexSchema.parse(json);
    const enabled = index.enabled.flatMap(row => {
      const parsed = approvedIdentity.safeParse(row);
      if (parsed.success) return [parsed.data];
      errors.push('Invalid extension index entry.');
      return [];
    });
    const results = await Promise.all(enabled.map(async (pkg) => {
      if (enabled.filter(row => row.id === pkg.id).length !== 1) {
        return { error: 'Ambiguous enabled extension ' + pkg.id };
      }
      try {
        const packageUrl = new URL(pkg.id + '/' + pkg.version + '/', url);
        const json = await fetchJson(new URL('manifest.json', packageUrl), fetcher, pkg.approvedFiles?.['manifest.json']);
        if (json === undefined) throw Error('Manifest missing. Install the package and reload.');
        const schema = json && typeof json === 'object' && 'schemaVersion' in json ? json.schemaVersion : undefined;
        const parsed = schema === 3 ? extensionManifest.safeParse(json)
          : z.union([manifestSchema, executableManifest]).safeParse(json);
        if (!parsed.success) {
          if (schema === 3) {
            const issue = parsed.error.issues[0];
            throw Error('Panel ' + issue.path.join('.') + ' · ' + issue.message + ' · expected Studio API 1.4, 1.5, 1.6 or 1.7.');
          }
          const supported = schema === 1 ? '1.0' : schema === 2 ? '1.1' : schema === 3 ? '1.4 or 1.5' : undefined;
          throw Error(supported ? 'Invalid manifest or incompatible Studio API. Expected ' + supported + '.' : 'Unsupported manifest schema.');
        }
        const manifest = parsed.data;
        if (manifest.schemaVersion !== 1 && !pkg.approvedFiles) throw Error('Executable approval required.');
        if (manifest.id !== pkg.id || manifest.version !== pkg.version) throw Error('Index and manifest identities differ.');
        return { manifest, packageUrl, approvedFiles: pkg.approvedFiles };
      } catch (cause) {
        return { error: pkg.id + '@' + pkg.version + ' · ' + String(cause).slice(0, 240) };
      }
    }));
    for (const result of results) {
      if (!result.manifest) {
        errors.push(result.error);
        continue;
      }
      if (result.manifest.schemaVersion === 3) {
        for (const panel of result.manifest.panels) {
          const key = result.manifest.id + '/' + panel.id;
          const sha256 = result.approvedFiles?.[panel.entry];
          if (!sha256) errors.push('Entry approval required for ' + key);
          else panels.push({ ...panel, key, url: new URL(panel.entry, result.packageUrl).href, sha256 });
        }
        continue;
      }
      if (result.manifest.schemaVersion === 2) {
        registerCustom(result.manifest, result.packageUrl, result.approvedFiles ?? {}, associations, errors);
        continue;
      }
      const { id, bindings } = result.manifest;
      for (const row of bindings) {
        const parsed = binding.safeParse(row);
        if (!parsed.success) {
          const field = parsed.error.issues[0];
          errors.push('Invalid binding in ' + id + ' · ' + field.path.join('.') + ' ' + field.message);
          continue;
        }
        const data = parsed.data;
        const bindingId = id + '/' + data.id;
        if (bindingProblem(result.manifest, data, producerKind(data.blockType) ? [] : undefined) ||
            data.contracts.some(c => !spectrumContracts.some(valid => c.transport === valid.transport &&
              c.payloadFormat === valid.payloadFormat && c.wire === valid.wire && c.decoderId === valid.decoderId))) {
          errors.push('Conflicting or unsupported binding ' + bindingId);
          continue;
        }
        const published = publishedVisualizations[data.visualization];
        associations.push({
          blockType: data.blockType,
          view: { bindingId, visualizationId: data.visualization, kind: published.kind, rendererId: 'plot',
            title: data.title ?? published.title, contracts: data.contracts, parameters: data.parameters },
        });
      }
    }
  } catch {
    errors.push('Invalid Studio extension index.');
  }
  return { panels, associations, errors: [...new Set(errors)] };
}

export async function initializeExtensions(location: Location) {
  const { panels, associations, errors } = await loadExtensionCatalog(new URL(import.meta.env.DEV ? '/' : '.', location.href));
  installDeclarativeAssociations(associations, errors);
  installPanelExtensions(panels);
  for (const error of errors) console.warn('[gr4-studio:extensions]', error);
}
