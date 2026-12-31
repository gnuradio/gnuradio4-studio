import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PanelContext, VisualizationModule } from '../../../../sdk/index';
import type { StreamSource } from '../../runtime-session/model/stream-identity';
import { ModulePanel } from './module-panel';
import { snapshots } from './snapshot-hub';
import { loadVerifiedModule } from './verified-module';

const host = vi.hoisted(() => ({
  root: { get ownerDocument() { return document; }, clientWidth: 300, clientHeight: 200, replaceChildren: vi.fn() },
  setError: vi.fn(),
  dispose: undefined as (() => void) | undefined,
}));

// Run the panel's effects without a browser DOM. The mount sees the same
// context and persistence callback as a mounted React panel.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (value: unknown) => ({ current: value === null ? host.root : value }),
  useState: () => [undefined, host.setError],
  useContext: () => undefined,
  useLayoutEffect: (effect: () => void) => effect(),
  useEffect: (effect: () => () => void) => { host.dispose = effect(); },
}));
vi.mock('../../themes/theme-store', () => ({ useTheme: () => ({ id: 'test', tokens: {} }) }));
vi.mock('./verified-module', () => ({ loadVerifiedModule: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', { matchMedia: () => new EventTarget(), ResizeObserver: class { observe() {} disconnect() {} } });
});
afterEach(() => {
  host.dispose?.();
  vi.unstubAllGlobals();
});

function start(mount: VisualizationModule['mount'], savedVersion = 1, {
  config = { original: true } as unknown,
  migrateConfig = (() => ({ migrated: true })) as NonNullable<VisualizationModule['migrateConfig']>,
  source = undefined as StreamSource | undefined,
} = {}) {
  vi.mocked(loadVerifiedModule).mockResolvedValue({ mount, migrateConfig });
  const save = vi.fn();
  ModulePanel({
    entry: {
      source, nodeBlockTypeId: 'test', panel: { id: 'panel', nodeId: 'sink', kind: 'visualization', visible: true,
        visualizationId: 'test/panel', bindingId: 'test/binding', previewOnCanvas: false,
        configVersion: savedVersion, config },
    },
    view: { kind: 'visualization', rendererId: 'module', contracts: [], visualizationId: 'test/panel', bindingId: 'test/binding',
      module: { url: '/panel.mjs', sha256: 'hash', configVersion: 2, read: [], write: [] } },
    details: { blockTypeId: 'test', displayName: 'Test', inputPorts: [], outputPorts: [], parameters: [] },
    wire: 'binary', save,
  });
  return save;
}

it.each(['throws', 'returns an invalid instance'])('discards mount saves when mount %s', async failure => {
  const destroy = vi.fn();
  const save = start((_, context) => {
    context.saveConfig({ changed: true });
    if (failure === 'throws') throw Error('Failed after saving');
    return { destroy, update: undefined! };
  });
  await vi.waitFor(() => expect(host.setError).toHaveBeenCalledOnce());
  expect(save).not.toHaveBeenCalled();
  expect(destroy).toHaveBeenCalledTimes(failure === 'throws' ? 0 : 1);
});

it.each(['input', 'output'])('preserves the original record when migration %s exceeds the value limit', async invalid => {
  const withinLimit = { bins: Array(2046).fill(0) };
  const overLimit = { bins: Array(2047).fill(0) };
  const mount = vi.fn();
  const migrateConfig = vi.fn(() => overLimit);
  const save = start(mount, 1, { config: invalid === 'input' ? overLimit : withinLimit, migrateConfig });
  await vi.waitFor(() => expect(host.setError).toHaveBeenCalledWith(expect.stringContaining('structural limits')));
  if (invalid === 'input') expect(migrateConfig).not.toHaveBeenCalled();
  else expect(migrateConfig).toHaveBeenCalledExactlyOnceWith(1, withinLimit);
  expect(mount).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('reports connection state for the remaining subscriptions and starts fresh after final release', async () => {
  const sockets: Socket[] = [];
  class Socket {
    onopen?: () => void;
    onmessage?: (event: { data: ArrayBuffer }) => void;
    close = vi.fn();
    constructor() { sockets.push(this); }
  }
  vi.stubGlobal('WebSocket', Socket);
  const update = vi.fn();
  const first = vi.fn();
  const second = vi.fn();
  let context!: PanelContext;
  const releases: (() => void)[] = [];
  start((_, ctx, initial) => {
    context = ctx;
    expect(initial.connection).toBe('none');
    releases.push(ctx.subscribe(first), ctx.subscribe(second));
    return { update, destroy: vi.fn() };
  }, 2, { source: {
    sessionId: 's', execution: 'run', streamId: 'sink', nodeId: 'sink', transport: 'websocket',
    endpoint: '/api/sessions/s/streams/sink/ws', format: 'org.example.data.v1', legacy: false,
  } });
  const expectConnection = (connection: string) =>
    vi.waitFor(() => expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ connection })));
  await expectConnection('connecting');
  expect(sockets).toHaveLength(1);
  sockets[0].onopen!();
  await expectConnection('open');
  releases[0]();
  releases[0]();
  expect(sockets[0].close).not.toHaveBeenCalled();
  sockets[0].onmessage!({ data: new ArrayBuffer(1) });
  await vi.waitFor(() => expect(second).toHaveBeenCalledOnce());
  expect(first).not.toHaveBeenCalled();
  await expectConnection('open');

  releases[1]();
  await expectConnection('none');
  expect(sockets[0].close).toHaveBeenCalledOnce();
  expect(snapshots.diagnostics()).toEqual([]);
  const release = context.subscribe(first);
  await expectConnection('connecting');
  expect(sockets).toHaveLength(2);
  sockets[1].onopen!();
  await expectConnection('open');
  release();
  await expectConnection('none');
});

it('persists a migration after a valid mount', async () => {
  const save = start((_, _context, initial) => {
    expect(initial.config.values).toEqual({ migrated: true });
    return { update: vi.fn(), destroy: vi.fn() };
  });
  await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith('panel', 2, { migrated: true }));
});

it.each([1, 2])('commits the last mount save and subsequent saves from saved version %i', async savedVersion => {
  let context: PanelContext;
  const update = vi.fn();
  const save = start((_, ctx) => {
    context = ctx;
    ctx.saveConfig({ draft: true });
    ctx.saveConfig({ final: true });
    expect(save).not.toHaveBeenCalled();
    return { update, destroy: vi.fn() };
  }, savedVersion);
  await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith('panel', 2, { final: true }));
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ config: { version: 2, values: { final: true }, persistent: true } }));
  context!.saveConfig({ later: true });
  expect(save).toHaveBeenNthCalledWith(2, 'panel', 2, { later: true });
});
