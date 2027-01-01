import { useGraphTabsStore } from '../graph-tabs/store/graphTabsStore';
import { createUntitledDocumentIdentity, upgradedDocumentIdentity } from './document-persistence-service';
import { detectDocumentPersistenceCapabilities } from './document-persistence-capabilities';
import { deserializeDocumentText } from './document-serialization';

// Only the desktop main process chooses a file. Application documents have
// neither an editor write token nor a recovery checkpoint.
export async function openStartupDocument(win: Window) {
  const file = await win.gr4StudioShell?.readLaunch?.();
  if (!file) throw Error('The desktop did not provide a startup file.');
  const { snapshot, upgraded, contentHash } = deserializeDocumentText(file.content, file.name);
  const capabilities = detectDocumentPersistenceCapabilities(win);
  useGraphTabsStore.getState().createTab({
    snapshot,
    document: upgraded ? upgradedDocumentIdentity(capabilities, snapshot.metadata.name) : {
      ...createUntitledDocumentIdentity(capabilities),
      displayName: file.name, isUntitled: false,
      sourceKind: file.token ? 'file_handle' : 'imported_file',
      nativeFileToken: file.token, hasWritableBacking: Boolean(file.token),
      filePathHint: file.name, lastPersistedContentHash: contentHash,
    },
  });
}
