import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGraphTabsStore, type EditorSnapshot } from '../graph-tabs/store/graphTabsStore';
import { createWorkspaceRecovery, type WorkspaceCheckpoint, type WorkspaceStorage } from './workspace-recovery';
import { serializeEditorSnapshot } from './document-serialization';

const win = {} as Window;
const snapshot = (name: string, text = 'draft'): EditorSnapshot => ({
  metadata: { name, studioPanels: [], studioVariables: [{ id: 'var-1', name: 'gain', binding: { kind: 'literal', value: 2 } }] },
  nodes: [{ instanceId: 'note', blockTypeId: 'studio::Note', displayName: 'Note', position: { x: 20, y: 30 },
    parameters: { text: { bindingKind: 'literal', value: text } } }],
  edges: [],
});
function setup(initial: unknown = null) {
  let saved = initial;
  const storage: WorkspaceStorage = {
    read: vi.fn(async () => saved),
    write: vi.fn(async (value) => { saved = value; }),
  };
  const warning = vi.fn();
  return {
    storage, warning, recovery: createWorkspaceRecovery(win, storage, warning),
    saved: () => saved as WorkspaceCheckpoint,
    writeSync: vi.fn((value: WorkspaceCheckpoint) => { saved = value; }),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  useGraphTabsStore.setState({ tabs: [], activeTabId: null, initialized: false, recoveryWarning: null });
});
afterEach(() => vi.useRealTimers());

describe('workspace recovery', () => {
  it('restores tab order, selection, untitled edits and dirty baselines across a restart', async () => {
    const { recovery, storage } = setup();
    await recovery.restore();
    const state = useGraphTabsStore.getState();
    state.initializeFromSnapshot(snapshot('Untitled.gr4s'));
    const first = useGraphTabsStore.getState().tabs[0];
    state.updateTabSnapshot(first.id, snapshot('Untitled.gr4s', 'unsaved edits'), { dirty: true });
    const second = state.createTab({ snapshot: snapshot('second.gr4s'), document: {
      ...first.document, displayName: 'second.gr4s', isUntitled: false, sourceKind: 'imported_file',
    } });
    state.setActiveTab(first.id);
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);

    const restored = await createWorkspaceRecovery(win, storage, vi.fn()).restore();
    expect(restored?.activeTabIndex).toBe(0);
    expect(restored?.tabs.map((tab) => tab.document.displayName)).toEqual(['Untitled.gr4s', 'second.gr4s']);
    expect(restored?.tabs[0].snapshot.nodes[0].parameters.text.value).toBe('unsaved edits');
    expect(restored?.tabs[0].snapshot.metadata.studioVariables).toEqual(first.snapshot.metadata.studioVariables);
    expect(restored?.tabs[0].document).toMatchObject({ isDirty: true, isUntitled: true,
      lastPersistedContentHash: first.document.lastPersistedContentHash });
    expect(restored?.tabs[0].document.internalDocumentId).not.toBe(first.document.internalDocumentId);
    // A closed tab disappears from the next recovery checkpoint.
    state.closeTab(second.id);
    recovery.flush(useGraphTabsStore.getState());
    expect((await createWorkspaceRecovery(win, storage, vi.fn()).restore())?.tabs).toHaveLength(1);
  });

  it('retains browser file handles without requesting permission, and keeps uploads usable without a file', async () => {
    const { recovery, storage } = setup();
    await recovery.restore();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    const tab = useGraphTabsStore.getState().tabs[0];
    const handle = { getFile: vi.fn(), requestPermission: vi.fn() } as unknown as FileSystemFileHandle;
    useGraphTabsStore.getState().patchTabDocument(tab.id, (document) => ({
      ...document, sourceKind: 'file_handle', fileHandle: handle, hasWritableBacking: true, isUntitled: false,
    }));
    recovery.flush(useGraphTabsStore.getState());
    const restored = await createWorkspaceRecovery(win, storage, vi.fn()).restore();
    expect(restored?.tabs[0].document.fileHandle).toBe(handle);
    expect(restored?.tabs[0].document.hasWritableBacking).toBe(true);
    expect(handle.getFile).not.toHaveBeenCalled();
    expect((handle as unknown as { requestPermission: unknown }).requestPermission).not.toHaveBeenCalled();
    useGraphTabsStore.getState().patchTabDocument(tab.id, (document) => ({
      ...document, sourceKind: 'imported_file', fileHandle: null, hasWritableBacking: false,
    }));
    recovery.flush(useGraphTabsStore.getState());
    expect((await createWorkspaceRecovery(win, storage, vi.fn()).restore())?.tabs[0].document.hasWritableBacking).toBe(false);
  });

  it('coalesces changes and writes the latest state synchronously on desktop close', async () => {
    const { storage, recovery } = setup();
    storage.writeSync = vi.fn();
    await recovery.restore();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    recovery.schedule(useGraphTabsStore.getState());
    useGraphTabsStore.getState().createTab();
    recovery.schedule(useGraphTabsStore.getState());
    recovery.flush(useGraphTabsStore.getState(), true);
    expect(storage.writeSync).toHaveBeenCalledWith(expect.objectContaining({ activeTabIndex: 1, tabs: expect.any(Array) }));
    expect((vi.mocked(storage.writeSync).mock.calls[0][0]).tabs).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('skips a malformed tab and still selects a surviving tab at its original index', async () => {
    const { recovery, saved } = setup();
    await recovery.restore();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    recovery.flush(useGraphTabsStore.getState());
    const valid = saved().tabs[0];
    const { recovery: restarted, warning } = setup({ version: 1, activeTabIndex: 2,
      tabs: [valid, { ...valid, content: 'broken' }, { ...valid, document: { ...valid.document, displayName: 'third.gr4s' } }] });
    const restored = await restarted.restore();
    expect(restored?.tabs).toHaveLength(2);
    expect(restored?.activeTabIndex).toBe(1);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Some tabs'));
  });

  it('identifies an unsupported graph version and still restores the valid tab', async () => {
    const { recovery, saved } = setup();
    await recovery.restore();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('valid.gr4s'));
    recovery.flush(useGraphTabsStore.getState());
    const valid = saved().tabs[0];
    const unsupported = { ...valid, content: JSON.stringify({ ...JSON.parse(valid.content), version: 99 }) };
    const { recovery: restarted, warning } = setup({
      version: 1, activeTabIndex: 0, tabs: [unsupported, valid],
    });

    const restored = await restarted.restore();
    expect(restored?.tabs).toHaveLength(1);
    expect(restored?.tabs[0].snapshot.metadata.name).toBe(valid.document.displayName);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Unsupported graph document version: 99'));
  });

  it.each([
    ['incomplete v1', '{"format":"gr4-studio.graph","version":1}'],
    ['malformed', '{"format":"gr4-studio.graph","version":2}'],
  ])('recovers subsequent edits when all saved documents are %s', async (_kind, content) => {
    const initial = setup();
    const store = useGraphTabsStore.getState();
    store.initializeFromSnapshot(snapshot('Untitled.gr4s'));
    const tab = useGraphTabsStore.getState().tabs[0];
    initial.recovery.flush(useGraphTabsStore.getState());
    const { storage, recovery, warning, saved, writeSync } = setup({
      version: 1, activeTabIndex: 0, tabs: [{ ...initial.saved().tabs[0], content }],
    });
    storage.writeSync = writeSync;
    expect((await recovery.restore())?.tabs).toEqual([]);
    expect(warning).toHaveBeenCalledWith(expect.stringMatching(/restore/i));

    store.updateTabSnapshot(tab.id, snapshot('Untitled.gr4s', 'scheduled edit'), { dirty: true });
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(saved().tabs[0].content).toContain('scheduled edit');
    const archive = [{ displayName: tab.document.displayName, content }];
    expect(saved().archive).toEqual(archive);

    store.updateTabSnapshot(tab.id, snapshot('Untitled.gr4s', 'final edit'), { dirty: true });
    recovery.flush(useGraphTabsStore.getState(), true);
    expect(storage.writeSync).toHaveBeenCalledOnce();
    expect(storage.write).toHaveBeenCalledTimes(1);
    const restored = await createWorkspaceRecovery(win, storage, vi.fn()).restore();
    expect(restored?.archive).toEqual(archive);
    expect(restored?.tabs[0].snapshot.nodes[0].parameters.text.value).toBe('final edit');
    expect(restored?.tabs[0].document.isDirty).toBe(true);
  });

  it('keeps failed conversions through immediate close and subsequent edits without duplicating the archive', async () => {
    const store = useGraphTabsStore.getState();
    store.initializeFromSnapshot(snapshot('Untitled.gr4s'));
    const initial = setup();
    initial.recovery.flush(useGraphTabsStore.getState());
    const valid = initial.saved().tabs[0];
    const content = JSON.stringify({ ...JSON.parse(valid.content), version: 1, graph: {} }, null, 2) + '\n';
    const legacy = { ...valid, content, document: { ...valid.document, isDirty: true } };
    const { recovery, storage, saved, writeSync } = setup({
      version: 1, activeTabIndex: 2, tabs: [legacy, valid, valid],
    });
    storage.writeSync = writeSync;
    const restored = (await recovery.restore())!;
    expect(restored.activeTabIndex).toBe(1);
    useGraphTabsStore.setState({ tabs: [], activeTabId: null, initialized: false });
    store.restoreTabs(restored.tabs, restored.activeTabIndex);
    const active = useGraphTabsStore.getState().activeTabId!;
    store.updateTabSnapshot(active, snapshot('Untitled.gr4s', 'last edit'), { dirty: true });
    recovery.schedule(useGraphTabsStore.getState());
    recovery.flush(useGraphTabsStore.getState(), true);
    expect(writeSync).toHaveBeenCalledOnce();
    const archive = [{ content, displayName: legacy.document.displayName }];
    expect(saved().archive).toEqual(archive);

    const restart = createWorkspaceRecovery(win, storage, vi.fn());
    const reopened = (await restart.restore())!;
    expect(reopened.archive).toEqual(archive);
    expect(reopened.tabs).toHaveLength(2);
    expect(reopened.tabs[reopened.activeTabIndex].snapshot.nodes[0].parameters.text.value).toBe('last edit');
    store.createTab();
    restart.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    expect(storage.write).toHaveBeenCalledOnce();
    expect(saved().tabs).toHaveLength(3);
    expect(saved().archive).toEqual(archive);
  });

  it('upgrades v1 tabs and archived drafts once, without write access or changing the selected tab', async () => {
    const store = useGraphTabsStore.getState();
    store.initializeFromSnapshot(snapshot('active.gr4s'));
    store.patchTabDocument(useGraphTabsStore.getState().tabs[0].id, document => ({
      ...document, displayName: 'active.gr4s', isUntitled: false,
    }));
    const initial = setup();
    initial.recovery.flush(useGraphTabsStore.getState());
    const valid = initial.saved().tabs[0];
    const content = JSON.stringify({ ...JSON.parse(valid.content), version: 1 });
    const legacy = { content, document: { ...valid.document, isDirty: false, isUntitled: false,
      displayName: 'old.gr4s', fileHandle: { getFile: vi.fn() }, nativeFileToken: 'old-file' } };
    const failed = { content: 'bad JSON', displayName: 'broken.gr4s' };
    const archived = { content, displayName: 'recovered.gr4s' };
    const checkpoint = { version: 1, tabs: [legacy, valid], activeTabIndex: 1, archive: [archived, failed] };
    const { storage, saved, warning, recovery } = setup(checkpoint);
    const restored = (await recovery.restore())!;
    expect(restored.activeTabIndex).toBe(1);
    expect(restored.tabs.map(row => row.document.displayName)).toEqual(['old-v2.gr4s', 'active.gr4s', 'recovered-v2.gr4s']);
    for (const row of [restored.tabs[0], restored.tabs[2]]) {
      expect(row.document).toMatchObject({ documentFormat: 'gr4-studio.graph@2', isDirty: true,
        hasWritableBacking: false, fileHandle: null, lastPersistedContentHash: 'unsaved' });
      expect(row.document.nativeFileToken).toBeUndefined();
      expect(row.snapshot.metadata.name).toBe(row.document.displayName);
      expect(row.snapshot.nodes[0].parameters.text.value).toBe('draft');
    }
    expect(restored.archive).toEqual([failed]);
    expect(warning).toHaveBeenLastCalledWith(null);
    useGraphTabsStore.setState({ tabs: [], activeTabId: null, initialized: false });
    store.restoreTabs(restored.tabs, restored.activeTabIndex);
    vi.mocked(storage.write).mockRejectedValueOnce(new Error('disk full'));
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    expect(saved()).toEqual(checkpoint);
    recovery.flush(useGraphTabsStore.getState());
    expect(saved().archive).toEqual([failed]);
    expect(saved().tabs.map(row => JSON.parse(row.content).version)).toEqual([2, 2, 2]);
    const again = (await createWorkspaceRecovery(win, storage, vi.fn()).restore())!;
    expect(again.upgraded).toBe(false);
    expect(again.tabs).toHaveLength(3);
    expect(again.tabs[2].document).toMatchObject({ displayName: 'recovered-v2.gr4s', isDirty: true });
    expect(again.archive).toEqual([failed]);
  });

  it('retains the original draft on failed scheduled and final writes and retries with the archive', async () => {
    const content = '{"format":"gr4-studio.graph","version":1}';
    const original = { version: 1, activeTabIndex: 0, tabs: [{ content }] };
    const { recovery, storage, saved, warning } = setup(original);
    const draft = { displayName: 'Tab 1', content };
    expect((await recovery.restore())?.archive).toEqual([draft]);
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    vi.mocked(storage.write).mockRejectedValueOnce(new Error('quota'));
    storage.writeSync = () => { throw new Error('disk full'); };
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    expect(saved()).toEqual(original);
    expect(warning).toHaveBeenLastCalledWith(expect.stringContaining('could not be backed up'));
    recovery.flush(useGraphTabsStore.getState(), true);
    expect(saved()).toEqual(original);
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    expect(saved().archive).toEqual([draft]);
    expect(saved().tabs[0].content).toContain('draft');
  });

  it.each([{ version: 99, activeTabIndex: 0, tabs: [] }, { version: 1, activeTabIndex: 'invalid', tabs: [] },
    { version: 1, activeTabIndex: 0, tabs: [], archive: [{ content: 1 }] }])
  ('preserves a malformed or unsupported recovery envelope', async (checkpoint) => {
    const { storage, recovery, warning, writeSync } = setup(checkpoint);
    storage.writeSync = writeSync;
    expect(await recovery.restore()).toBeUndefined();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    recovery.flush(useGraphTabsStore.getState(), true);
    expect(storage.write).not.toHaveBeenCalled();
    expect(writeSync).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('The checkpoint is malformed or has an unsupported format. Tab recovery is unavailable.'));
  });

  it('reports genuine read failures and leaves existing storage untouched', async () => {
    const warning = vi.fn();
    const storage: WorkspaceStorage = {
      read: vi.fn().mockRejectedValue(new Error('storage disabled')),
      write: vi.fn(),
      writeSync: vi.fn(),
    };
    const recovery = createWorkspaceRecovery(win, storage, warning);
    expect(await recovery.restore()).toBeUndefined();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Recovery storage could not be read. Tab recovery is unavailable.'));
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    recovery.schedule(useGraphTabsStore.getState());
    await vi.advanceTimersByTimeAsync(250);
    recovery.flush(useGraphTabsStore.getState(), true);
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.writeSync).not.toHaveBeenCalled();
    expect(useGraphTabsStore.getState().tabs).toHaveLength(1);
  });

  it('reports a failed write without interrupting editing', async () => {
    const { storage, recovery, warning } = setup();
    await recovery.restore();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s'));
    vi.mocked(storage.write).mockRejectedValue(new Error('quota exceeded'));
    recovery.flush(useGraphTabsStore.getState());
    await Promise.resolve();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('could not be backed up'));
    expect(useGraphTabsStore.getState().tabs).toHaveLength(1);
  });

  it('restored dirty content remains dirty when loaded into the tabs store', async () => {
    const { recovery, storage } = setup();
    await recovery.restore();
    useGraphTabsStore.getState().initializeFromSnapshot(snapshot('Untitled.gr4s', 'saved'));
    const tab = useGraphTabsStore.getState().tabs[0];
    useGraphTabsStore.getState().updateTabSnapshot(tab.id, snapshot('Untitled.gr4s', 'draft'), { dirty: true });
    recovery.flush(useGraphTabsStore.getState());
    const restored = (await createWorkspaceRecovery(win, storage, vi.fn()).restore())!;
    useGraphTabsStore.setState({ tabs: [], activeTabId: null, initialized: false });
    useGraphTabsStore.getState().restoreTabs(restored.tabs, restored.activeTabIndex);
    const recovered = useGraphTabsStore.getState().tabs[0];
    expect(recovered.document.isDirty).toBe(true);
    expect(serializeEditorSnapshot(recovered.snapshot).contentHash).not.toBe(recovered.document.lastPersistedContentHash);
    const added = useGraphTabsStore.getState().createTab();
    expect(added.id).not.toBe(recovered.id);
    useGraphTabsStore.getState().restoreTabs(restored.tabs, 0);
    expect(useGraphTabsStore.getState().tabs).toHaveLength(2);
  });
});

it('checkpoints workspace-only edits with one unavailable instrument across two boards', async () => {
  const { recovery, storage } = setup();
  await recovery.restore();
  const tabs = useGraphTabsStore.getState();
  const original = snapshot('Untitled.gr4s');
  original.metadata.studioPanels = [{ id: 'p', nodeId: 'note', kind: 'visualization',
    visualizationId: 'missing/view', previewOnCanvas: false, visible: false, config: { color: 'amber' }, bindings: {} }];
  const tab = tabs.createTab({ snapshot: original });
  const edited = structuredClone(original);
  edited.metadata.workspaces = { active: 'a', boards: ['a', 'b', 'c'].map((id, i) => ({
    id, name: id, overlap: false, snap: true,
    placements: i === 2 ? [] : [{ panelId: 'p', x: i, y: 0, width: 320, height: 240, hidden: i === 1 }],
  })) };
  expect(serializeEditorSnapshot(edited).contentHash).not.toBe(serializeEditorSnapshot(original).contentHash);
  tabs.updateTabSnapshot(tab.id, edited, { dirty: true });
  tabs.createTab();
  recovery.flush(useGraphTabsStore.getState());
  const restored = await createWorkspaceRecovery(win, storage, vi.fn()).restore();
  expect(restored?.tabs[0].snapshot.metadata).toMatchObject(edited.metadata);
  expect(restored?.tabs[0].document.isDirty).toBe(true);
  expect(restored?.tabs[1].snapshot.metadata.workspaces).toBeUndefined();
});
