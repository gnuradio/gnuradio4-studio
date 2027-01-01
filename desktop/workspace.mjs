import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

function recoveryArchive(entries = []) {
  if (!Array.isArray(entries) || entries.some((entry) =>
    typeof entry?.displayName !== 'string' || typeof entry.content !== 'string')) {
    throw new Error('Invalid workspace archive.');
  }
  return entries.map(({ displayName, content }) => ({ displayName, content }));
}

// Paths stay in the main process. Renderer-supplied paths never grant file access.
export function createDesktopWorkspace({ getPath, resolveToken, rememberFile }) {
  return {
    async load() {
      let content;
      try {
        content = await fs.promises.readFile(getPath(), 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      // Pass an invalid envelope to the renderer without exposing file contents or backing paths.
      let workspace;
      try { workspace = JSON.parse(content); } catch { return false; }
      if (workspace?.version !== 1 || !Array.isArray(workspace.tabs)) return false;
      const tabs = await Promise.all(workspace.tabs.map(async (entry) => {
        if (typeof entry?.content !== 'string') return null;
        const { content, document, backingPath } = entry;
        if (!document || typeof document !== 'object') return { content };
        let nativeFileToken;
        if (typeof backingPath === 'string' && path.isAbsolute(backingPath)) {
          try {
            if ((await fs.promises.stat(backingPath)).isFile()) nativeFileToken = rememberFile(backingPath).token;
          } catch { /* Recover the snapshot even when its original file is missing. */ }
        }
        return { content, document: { ...document, fileHandle: null, nativeFileToken } };
      }));
      return { version: 1, activeTabIndex: workspace.activeTabIndex, tabs, archive: recoveryArchive(workspace.archive) };
    },
    // Synchronous only for a small, debounced checkpoint and the final beforeunload
    // checkpoint. A completed IPC reply means closing cannot interrupt this write.
    save(workspace) {
      if (workspace?.version !== 1 || !Array.isArray(workspace.tabs)
        || workspace.tabs.some((tab) => typeof tab?.content !== 'string' || !tab.document)) {
        throw new Error('Invalid workspace checkpoint.');
      }
      const tabs = workspace.tabs.map((tab) => {
        const { nativeFileToken, fileHandle: _handle, ...document } = tab.document;
        return { content: tab.content, document, backingPath: resolveToken(nativeFileToken) };
      });
      const archive = recoveryArchive(workspace.archive);
      const destination = getPath();
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const temporary = `${destination}.${randomUUID()}.tmp`;
      try {
        fs.writeFileSync(temporary, JSON.stringify({ version: 1, activeTabIndex: workspace.activeTabIndex, tabs, archive }),
          { flag: 'wx', mode: 0o600 });
        fs.renameSync(temporary, destination);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    },
  };
}
