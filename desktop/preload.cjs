const { contextBridge, ipcRenderer } = require('electron');

const controlPlaneBaseUrl =
  process.env.GR4_STUDIO_CONTROL_PLANE_BASE_URL || process.env.GR4_CONTROL_PLANE_URL || 'http://127.0.0.1:8080';
const backendMode = process.env.GR4_STUDIO_BACKEND_MODE || 'unknown';

// The renderer reads this injected runtime config before falling back to Vite env defaults.
contextBridge.exposeInMainWorld('gr4StudioRuntime', {
  controlPlaneBaseUrl,
  backendMode,
});

contextBridge.exposeInMainWorld('gr4StudioShell', {
  capabilities: { nativeMenus: true, nativeFiles: true },
  startup: process.argv.includes('--studio-startup=app') ? 'app' :
    process.argv.includes('--studio-startup=file') ? 'file' : undefined,
  deploy: (action, token) => ipcRenderer.invoke('gr4-studio:deploy', action, token),
  readLaunch: () => ipcRenderer.invoke('gr4-studio:launch'),
  ownedSession: id => ipcRenderer.send('gr4-studio:owned-session', id),
  themes: {
    load: () => ipcRenderer.invoke('gr4-studio:theme:load'),
    put: (theme) => ipcRenderer.invoke('gr4-studio:theme:put', theme),
    delete: (id) => ipcRenderer.invoke('gr4-studio:theme:delete', id),
    readSelected: () => ipcRenderer.invoke('gr4-studio:theme:readSelected'),
    writeSelected: (id) => ipcRenderer.invoke('gr4-studio:theme:writeSelected', id),
  },
  documents: {
    open: (input) => ipcRenderer.invoke('gr4-studio:document:open', input),
    saveAs: (input) => ipcRenderer.invoke('gr4-studio:document:saveAs', input),
    save: (input) => ipcRenderer.invoke('gr4-studio:document:save', input),
    listRecent: () => ipcRenderer.invoke('gr4-studio:document:listRecent'),
    rememberRecent: (input) => ipcRenderer.invoke('gr4-studio:document:rememberRecent', input),
    openRecent: (input) => ipcRenderer.invoke('gr4-studio:document:openRecent', input),
    removeRecent: (input) => ipcRenderer.invoke('gr4-studio:document:removeRecent', input),
    clearRecent: () => ipcRenderer.invoke('gr4-studio:document:clearRecent'),
    loadWorkspace: () => ipcRenderer.invoke('gr4-studio:document:loadWorkspace'),
    saveWorkspace: (input) => ipcRenderer.invoke('gr4-studio:document:saveWorkspace', input),
    saveWorkspaceSync: (input) => {
      const result = ipcRenderer.sendSync('gr4-studio:document:saveWorkspaceSync', input);
      if (result.error) throw new Error(result.error);
    },
  },
  setMenuState(state) {
    ipcRenderer.send('gr4-studio:menu-state', state);
  },
  getBootStatus() {
    return ipcRenderer.invoke('gr4-studio:boot-status:get');
  },
  onBootStatus(callback) {
    const listener = (_event, status) => {
      callback(status);
    };

    ipcRenderer.on('gr4-studio:boot-status', listener);
    return () => {
      ipcRenderer.removeListener('gr4-studio:boot-status', listener);
    };
  },
  onMenuCommand(callback) {
    const listener = (_event, command, argument) => {
      callback(command, argument);
    };

    ipcRenderer.on('gr4-studio:menu-command', listener);
    return () => {
      ipcRenderer.removeListener('gr4-studio:menu-command', listener);
    };
  },
  getControlPlaneDiagnostics() {
    return ipcRenderer.invoke('gr4-studio:control-plane-diagnostics:get');
  },
  getControlPlaneConsole() {
    return ipcRenderer.invoke('gr4-studio:control-plane-console:get');
  },
  onControlPlaneConsoleOutput(callback) {
    const listener = (_event, output) => {
      callback(output);
    };

    ipcRenderer.on('gr4-studio:control-plane-console:output', listener);
    return () => {
      ipcRenderer.removeListener('gr4-studio:control-plane-console:output', listener);
    };
  },
  revealControlPlaneLog() {
    return ipcRenderer.invoke('gr4-studio:control-plane-diagnostics:reveal');
  },
  presentation(action) {
    return ipcRenderer.invoke('gr4-studio:presentation', action);
  },
  openDisplayApplication(input) {
    return ipcRenderer.invoke('gr4-studio:display-application:open', input);
  },
  getDisplayApplicationLaunchSnapshot(launchId) {
    return ipcRenderer.invoke('gr4-studio:display-application:snapshot:get', launchId);
  },
});
