import { useRuntimeSessionStore } from '../runtime-session/store/runtimeSessionStore';
import { recoverRun, sameNodes } from '../runtime-session/model/recovery';
import { editorNodeIdentity } from '../graph-editor/model/types';
import { z } from 'zod';
import { useGraphTabsStore, type EditorSnapshot, type GraphTab } from '../graph-tabs/store/graphTabsStore';
import { detectDocumentPersistenceCapabilities } from './document-persistence-capabilities';
import { createUntitledDocumentIdentity, upgradedDocumentIdentity } from './document-persistence-service';
import { deserializeDocumentText, serializeEditorSnapshot } from './document-serialization';

const savedIdentity = z.object({
  runNonce: z.string().optional().catch(undefined),
  displayName: z.string().min(1),
  isUntitled: z.boolean(),
  isDirty: z.boolean(),
  sourceKind: z.enum(['untitled', 'file_handle', 'imported_file', 'downloaded_export', 'remote_document']),
  lastPersistedContentHash: z.string().nullable(),
  fileFingerprint: z.string().optional(),
  fileHandle: z.unknown().optional(),
  nativeFileToken: z.string().optional(),
});

const archivedGraph = z.object({ displayName: z.string(), content: z.string() });
type RecoveryArchive = Array<z.infer<typeof archivedGraph>>;
const recoverableText = z.object({
  content: z.string(),
  document: savedIdentity.pick({ displayName: true }).optional().catch(undefined),
});
const checkpointEnvelope = z.object({
  version: z.literal(1),
  activeTabIndex: z.number().int().nonnegative(),
  tabs: z.array(z.unknown()),
  archive: z.array(archivedGraph).default([]),
});
const savedTab = z.object({ content: z.string(), document: savedIdentity });

export type WorkspaceCheckpoint = {
  version: 1;
  activeTabIndex: number;
  tabs: Array<{ content: string; document: z.infer<typeof savedIdentity> }>;
  archive?: RecoveryArchive;
};
export type WorkspaceStorage = {
  read: () => Promise<unknown>;
  write: (workspace: WorkspaceCheckpoint) => Promise<void>;
  writeSync?: (workspace: WorkspaceCheckpoint) => void;
};
type WorkspaceTabs = { tabs: GraphTab[]; activeTabId: string | null };

// Keep the database open so a final pagehide checkpoint can start its transaction
// immediately. Handles are structured-cloned; reopening never requests permission.
export function createBrowserWorkspaceStorage(win: Window): WorkspaceStorage {
  let database: IDBDatabase | undefined;
  const connect = () => new Promise<IDBDatabase>((resolve, reject) => {
    let blocked = false;
    const request = win.indexedDB.open('gr4-studio-workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error('Workspace storage is blocked by another window.')); };
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      database = request.result;
      database.onversionchange = () => { database?.close(); database = undefined; };
      resolve(database);
    };
  });
  const transaction = (db: IDBDatabase, workspace?: WorkspaceCheckpoint) => new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction('workspace', workspace ? 'readwrite' : 'readonly');
    const store = tx.objectStore('workspace');
    const request = workspace ? store.put(workspace, 'current') : store.get('current');
    tx.oncomplete = () => resolve(workspace ?? request.result ?? null);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  return {
    read: async () => transaction(database ?? await connect()),
    write: async (workspace) => {
      await transaction(database ?? await connect(), workspace);
    },
  };
}

function checkpoint({ tabs, activeTabId }: WorkspaceTabs, archive: RecoveryArchive): WorkspaceCheckpoint {
  return {
    version: 1,
    archive,
    activeTabIndex: Math.max(0, tabs.findIndex((tab) => tab.id === activeTabId)),
    tabs: tabs.map(tab => {
      const run = useRuntimeSessionStore.getState().contextsByTabId[tab.id]?.recovery;
      const document = savedIdentity.parse(tab.document);
      if (run && sameNodes(run, tab.snapshot.nodes)) document.runNonce = run.receipt.nonce;
      return { content: serializeEditorSnapshot(tab.snapshot).content, document };
    }),
  };
}

export function createWorkspaceRecovery(win: Window, storage: WorkspaceStorage, onWarning: (warning: string | null) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: WorkspaceTabs | undefined;
  let storageUnavailable = false;
  // Commit rejected text and live tabs in the same transaction or atomic file
  // replacement. A failed write leaves the original checkpoint recoverable.
  let archive: RecoveryArchive = [];
  let restoreWarning: string | null = null;
  const writeFailed = () => onWarning('Open tabs could not be backed up. Tab recovery is unavailable until a checkpoint can be written. Save your documents before closing Studio.');
  const unavailable = (reason: string) => {
    storageUnavailable = true;
    onWarning(`Open tabs could not be restored. ${reason} Tab recovery is unavailable. Save your documents before closing Studio.`);
  };
  const flush = (state = latest, final = false) => {
    clearTimeout(timer);
    if (storageUnavailable || !state?.tabs.length) return;
    try {
      const workspace = checkpoint(state, archive);
      if (final && storage.writeSync) {
        storage.writeSync(workspace);
        onWarning(restoreWarning);
      } else {
        void storage.write(workspace).then(() => onWarning(restoreWarning), writeFailed);
      }
    } catch { writeFailed(); }
  };
  return {
    async restore() {
      let raw: unknown;
      try {
        raw = await storage.read();
      } catch {
        unavailable('Recovery storage could not be read.');
        return;
      }
      if (raw == null) return;
      const envelope = checkpointEnvelope.safeParse(raw);
      if (!envelope.success) {
        unavailable('The checkpoint is malformed or has an unsupported format.');
        return;
      }
      archive = [];
      const capabilities = detectDocumentPersistenceCapabilities(win);
      let upgraded = false;
      const tabs: Array<{ snapshot: EditorSnapshot; document: GraphTab['document'] }> = [];
      const nonces = new Map<EditorSnapshot, string>();
      const rejected: string[] = [];
      let activeTabIndex = 0;
      function restoreTab(content: string, displayName: string, document?: z.infer<typeof savedIdentity>) {
        const serialized = deserializeDocumentText(content, displayName);
        const { snapshot } = serialized;
        if (serialized.upgraded) {
          tabs.push({ snapshot, document: upgradedDocumentIdentity(capabilities, snapshot.metadata.name) });
          upgraded = true;
          return true;
        }
        if (!document) return false;
        const { fileHandle, runNonce, ...identity } = document;
        if (runNonce) {
          nonces.set(snapshot, runNonce);
          for (const node of snapshot.nodes) node[editorNodeIdentity] = Symbol();
        }
        const file = fileHandle as FileSystemFileHandle | undefined;
        const handle = typeof file?.getFile === 'function' ? file : null;
        const nativeFileToken = win.gr4StudioShell?.capabilities?.nativeFiles ? identity.nativeFileToken : undefined;
        tabs.push({
          snapshot,
          document: {
            ...createUntitledDocumentIdentity(capabilities),
            ...identity,
            nativeFileToken,
            fileHandle: handle,
            filePathHint: identity.isUntitled ? null : identity.displayName,
            hasWritableBacking: Boolean(nativeFileToken || handle),
            lastPersistedContentHash: identity.isDirty ? identity.lastPersistedContentHash ?? 'unsaved' : serialized.contentHash,
          },
        });
        return true;
      }
      for (const [index, entry] of envelope.data.tabs.entries()) {
        const savedEntry = savedTab.safeParse(entry);
        const graph = recoverableText.safeParse(entry);
        if (!graph.success) {
          rejected.push(`Tab ${index + 1}: invalid recovery entry.`);
          continue;
        }
        const { content } = graph.data;
        const displayName = graph.data.document?.displayName ?? `Tab ${index + 1}`;
        try {
          if (!restoreTab(content, displayName, savedEntry.data?.document)) throw new Error('Invalid recovery entry.');
          if (index === envelope.data.activeTabIndex) activeTabIndex = tabs.length - 1;
        } catch (error) {
          archive.push({ displayName, content });
          const reason = error instanceof Error ? error.message : 'Invalid graph document.';
          rejected.push(`Tab ${index + 1} (${displayName}): ${reason}`);
        }
      }
      // Append previously rejected v1 drafts without changing the selected tab.
      // The next atomic checkpoint replaces each original only with a valid v2 tab.
      const remaining = envelope.data.archive.filter(({ content, displayName }) => {
        try {
          return !restoreTab(content, displayName);
        } catch {
          return true;
        }
      });
      archive = [...remaining, ...archive];
      const summary = tabs.length ? 'Some tabs could not be restored.' : 'No saved tabs could be restored.';
      restoreWarning = rejected.length ? [summary, ...rejected].join(' ') : null;
      onWarning(restoreWarning);
      return { tabs, activeTabIndex, archive, upgraded, nonces };
    },
    schedule(state: WorkspaceTabs) {
      latest = state;
      clearTimeout(timer);
      timer = setTimeout(() => flush(), 250);
    },
    flush,
  };
}

let recovery: ReturnType<typeof createWorkspaceRecovery> | undefined;

// Called before mounting the editor, never from the display application route.
export async function initializeWorkspaceRecovery(win: Window) {
  const native = win.gr4StudioShell?.capabilities?.nativeFiles ? win.gr4StudioShell.documents : undefined;
  const storage: WorkspaceStorage = native ? {
    read: () => native.loadWorkspace(),
    write: (workspace) => native.saveWorkspace(workspace),
    writeSync: (workspace) => native.saveWorkspaceSync(workspace),
  } : createBrowserWorkspaceStorage(win);
  recovery = createWorkspaceRecovery(win, storage, (recoveryWarning) => useGraphTabsStore.setState({ recoveryWarning }));
  const restored = await recovery.restore();
  if (restored) {
    useGraphTabsStore.setState({ recoveryArchive: restored.archive });
    useGraphTabsStore.getState().restoreTabs(restored.tabs, restored.activeTabIndex);
    useGraphTabsStore.getState().tabs.forEach((tab, index) => {
      const nonce = restored.nonces.get(restored.tabs[index]?.snapshot);
      if (!nonce) return;
      const run = recoverRun(win, nonce, tab.snapshot.nodes);
      if (run) useRuntimeSessionStore.getState().resumeMonitoring(tab.id, run);
    });
    if (restored.upgraded) recovery.schedule(useGraphTabsStore.getState());
  }
  useRuntimeSessionStore.subscribe((state, previous) => {
    if (state.contextsByTabId !== previous.contextsByTabId &&
        useGraphTabsStore.getState().tabs.some(({ id }) =>
          state.contextsByTabId[id]?.recovery !== previous.contextsByTabId[id]?.recovery)) {
      recovery?.schedule(useGraphTabsStore.getState());
    }
  });
  useGraphTabsStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.activeTabId !== previous.activeTabId) recovery?.schedule(state);
  });
}

export function flushWorkspaceRecovery(activeEditor?: { tabId: string; snapshot: EditorSnapshot }) {
  const state = useGraphTabsStore.getState();
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== activeEditor?.tabId) return tab;
    const snapshot = { ...activeEditor.snapshot, metadata: { ...activeEditor.snapshot.metadata, name: tab.document.displayName } };
    const isDirty = serializeEditorSnapshot(snapshot).contentHash !== tab.document.lastPersistedContentHash;
    return { ...tab, snapshot, document: { ...tab.document, isDirty } };
  });
  recovery?.flush({ tabs, activeTabId: state.activeTabId }, true);
}
