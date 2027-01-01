/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STUDIO_WATERFALL_JSON_MAX_MIB?: '16' | '32';
  readonly VITE_CONTROL_PLANE_BASE_URL?: string;
  readonly VITE_CONTROL_PLANE_TRANSPORT?: 'http' | 'wasm';
  readonly VITE_CONTROL_PLANE_WASM_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  gr4StudioRuntime?: {
    readonly controlPlaneBaseUrl?: string;
    readonly backendMode?: 'local' | 'remote' | 'unknown';
  };
  gr4StudioShell?: {
    readonly startup?: 'app' | 'file';
    readonly deploy?: (action: 'run' | 'shortcut' | 'export', token: string) => Promise<void>;
    readonly readLaunch?: () => Promise<{ name: string; content: string; token?: string; application: boolean }>;
    readonly ownedSession?: (id: string) => void;
    readonly themes?: import('./features/themes/persistence').ThemePersistence;
    readonly capabilities?: { readonly nativeMenus: boolean; readonly nativeFiles?: boolean };
    readonly documents?: {
      open: (input?: { token?: string }) => Promise<{ token: string; name: string; content: string } | null>;
      saveAs: (input: { name: string; content: string; token?: string }) => Promise<{ token: string; name: string } | null>;
      save: (input: { token: string; content: string }) => Promise<{ token: string; name: string }>;
      listRecent: () => Promise<import('./features/document-file/recent-documents').RecentDocument[]>;
      rememberRecent: (input: { token: string; replaceId?: string }) => Promise<void>;
      openRecent: (input: { id: string }) => Promise<{ token: string; name: string; content: string }>;
      removeRecent: (input: { id: string }) => Promise<void>;
      clearRecent: () => Promise<void>;
      loadWorkspace: () => Promise<unknown>;
      saveWorkspace: (input: import('./features/document-file/workspace-recovery').WorkspaceCheckpoint) => Promise<void>;
      saveWorkspaceSync: (input: import('./features/document-file/workspace-recovery').WorkspaceCheckpoint) => void;
    };
    readonly setMenuState?: (state: { commands: import('./lib/commands/studio-commands').StudioCommandState; editingText: boolean;
      recentDocuments?: import('./features/document-file/recent-documents').RecentDocumentMenuEntry[] }) => void;
    readonly getBootStatus?: () => Promise<{
      phase: 'starting' | 'waiting-backend' | 'ready' | 'error';
      message: string;
      controlPlaneBaseUrl: string;
      backendMode: 'local' | 'remote' | 'unknown';
      source: 'default' | 'explicit' | 'managed';
      appServerOrigin?: string;
      probePath?: string;
      currentSessionRouting: 'app-api';
    }>;
    readonly onBootStatus?: (
      callback: (status: {
        phase: 'starting' | 'waiting-backend' | 'ready' | 'error';
        message: string;
        controlPlaneBaseUrl: string;
        backendMode: 'local' | 'remote' | 'unknown';
        source: 'default' | 'explicit' | 'managed';
        appServerOrigin?: string;
        probePath?: string;
        currentSessionRouting: 'app-api';
      }) => void,
    ) => () => void;
    readonly onMenuCommand?: (callback: (command: import('./lib/commands/studio-commands').StudioCommandId, argument?: string) => void) => () => void;
    readonly getControlPlaneDiagnostics?: () => Promise<
      | {
          available: true;
          logPath: string;
          content: string;
          lineCount: number;
          truncated: boolean;
          sizeBytes: number;
          modifiedAt: string;
          capturedAt: string;
        }
      | {
          available: false;
          reason: 'remote-backend' | 'not-configured' | 'not-found' | 'read-failed';
          message: string;
        }
    >;
    readonly getControlPlaneConsole?: () => Promise<
      | {
          available: true;
          content: string;
          cursor: number;
          truncated: boolean;
          updatedAt: string | null;
          logPath: string | null;
          running: boolean;
        }
      | {
          available: false;
          reason: 'remote-backend';
          message: string;
        }
    >;
    readonly onControlPlaneConsoleOutput?: (
      callback: (output: {
        cursor: number;
        text: string;
        replace: boolean;
        truncated: boolean;
        updatedAt: string | null;
        running: boolean;
      }) => void,
    ) => () => void;
    readonly revealControlPlaneLog?: () => Promise<{ ok: true } | { ok: false; error: string }>;
    readonly openDisplayApplication?: (input: {
      launchId: string;
      mode: 'new_tab' | 'popout';
      title?: string;
      snapshot?: unknown;
    }) => Promise<{ ok: true } | { ok: false; error: string }>;
    readonly presentation?: (action: 'return' | 'fullscreen') => Promise<boolean>;
    readonly getDisplayApplicationLaunchSnapshot?: (launchId: string) => Promise<unknown | null>;
  };
}
