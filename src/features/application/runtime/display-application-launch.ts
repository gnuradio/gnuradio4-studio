import type { ApplicationMode, StudioLayoutSpec } from '../../graph-document/model/studio-workspace';
import type { ExecutionState } from '../../runtime-session/store/runtimeSessionStore';
import type { ExpressionBinding } from '../../variables/model/types';
import type { WorkspacePanelViewModel } from '../../workspace/workspace-view';

const STORAGE_PREFIX = 'gr4-studio:display-application:';
const COMMAND_STORAGE_PREFIX = `${STORAGE_PREFIX}command:`;
const COMMAND_CHANNEL_NAME = 'gr4-studio:display-application:commands';

export type DisplayApplicationLaunchSnapshot = {
  launchId: string;
  sourceTabId: string;
  sessionId: string;
  sessionKey?: string;
  launchExecution?: string;
  submitted?: Record<string, string>;
  title: string;
  mode: Extract<ApplicationMode, 'new_tab' | 'popout'>;
  executionState: ExecutionState;
  panelEntries: WorkspacePanelViewModel[];
  layout: StudioLayoutSpec;
  workspaces?: import('../../graph-document/model/studio-workspace').InstrumentWorkspaces;
  // Existing display windows can restore an earlier single-board snapshot.
  board?: import('../../graph-document/model/studio-workspace').InstrumentWorkspace;
  createdAt: string;
};

export type DisplayApplicationVariableUpdateCommand = {
  type: 'variable-update';
  commandId: string;
  execution?: string;
  launchId: string;
  sourceTabId: string;
  variableName: string;
  binding: ExpressionBinding;
  createdAt: string;
};

type DisplaySettingsAccepted = {
  type: 'settings-accepted';
  commandId: string;
  sourceTabId: string;
  sessionId: string;
  executionId: string;
  uniqueName: string;
  names: string[];
};

export type DisplayApplicationCommand = DisplayApplicationVariableUpdateCommand | DisplaySettingsAccepted;

function createLaunchId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function storageKey(launchId: string): string {
  return `${STORAGE_PREFIX}${launchId}`;
}

function commandStorageKey(commandId: string): string {
  return `${COMMAND_STORAGE_PREFIX}${commandId}`;
}

export function writeDisplayApplicationLaunchSnapshot(
  input: Omit<DisplayApplicationLaunchSnapshot, 'launchId' | 'createdAt'>,
  storage: Storage = window.localStorage,
): DisplayApplicationLaunchSnapshot {
  const snapshot: DisplayApplicationLaunchSnapshot = {
    ...input,
    launchId: createLaunchId(),
    createdAt: new Date().toISOString(),
  };
  storage.setItem(storageKey(snapshot.launchId), JSON.stringify(snapshot));
  return snapshot;
}

export function clearDisplayLaunch(launchId: string) {
  window.localStorage.removeItem(storageKey(launchId));
}

// Move the handoff into this window so reload still works without leaving
// every previously opened display in the origin's persistent storage.
export function retainDisplayLaunch(snapshot: DisplayApplicationLaunchSnapshot) {
  window.sessionStorage.setItem(storageKey(snapshot.launchId), JSON.stringify(snapshot));
  clearDisplayLaunch(snapshot.launchId);
}

export function readDisplayApplicationLaunchSnapshot(
  launchId: string,
  storage: Storage = window.localStorage,
): DisplayApplicationLaunchSnapshot | null {
  const raw = storage.getItem(storageKey(launchId));
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as DisplayApplicationLaunchSnapshot;
    if (!parsed || parsed.launchId !== launchId || !parsed.sessionId || !Array.isArray(parsed.panelEntries)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildDisplayApplicationUrl(launchId: string, location: Location = window.location): string {
  if (location.protocol === 'file:' || import.meta.env.PROD) {
    const base = location.href.split('#')[0];
    return `${base}#/app-runtime/${encodeURIComponent(launchId)}`;
  }
  return `${location.origin}/app-runtime/${encodeURIComponent(launchId)}`;
}

export function publishDisplayApplicationVariableUpdate(
  input: Omit<DisplayApplicationVariableUpdateCommand, 'type' | 'commandId' | 'createdAt'>,
  storage: Storage = window.localStorage,
): DisplayApplicationVariableUpdateCommand {
  const command: DisplayApplicationVariableUpdateCommand = {
    ...input,
    type: 'variable-update',
    commandId: createLaunchId(),
    createdAt: new Date().toISOString(),
  };
  const serialized = JSON.stringify(command);
  storage.setItem(commandStorageKey(command.commandId), serialized);
  storage.removeItem(commandStorageKey(command.commandId));

  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(COMMAND_CHANNEL_NAME);
    channel.postMessage(command);
    channel.close();
  }

  return command;
}

// Notify the editor without persisting a stream of slider positions.
export function publishDisplaySettingsAccepted(input: Omit<DisplaySettingsAccepted, 'type' | 'commandId'>) {
  const command: DisplaySettingsAccepted = { ...input, type: 'settings-accepted', commandId: createLaunchId() };
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(COMMAND_CHANNEL_NAME);
    channel.postMessage(command);
    channel.close();
  } else {
    const key = commandStorageKey(command.commandId);
    window.localStorage.setItem(key, JSON.stringify(command));
    window.localStorage.removeItem(key);
  }
}

function parseDisplayApplicationCommand(value: unknown): DisplayApplicationCommand | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const command = value as Partial<DisplayApplicationCommand>;
  if (typeof command.commandId !== 'string' || typeof command.sourceTabId !== 'string') return null;
  if (command.type === 'settings-accepted') {
    return typeof command.sessionId === 'string' && typeof command.executionId === 'string' &&
      typeof command.uniqueName === 'string' && Array.isArray(command.names) &&
      command.names.every(name => typeof name === 'string') ? command as DisplaySettingsAccepted : null;
  }
  if (
    command.type !== 'variable-update' ||
    typeof command.launchId !== 'string' ||
    typeof command.variableName !== 'string' ||
    !command.binding ||
    typeof command.binding !== 'object'
  ) {
    return null;
  }

  return command as DisplayApplicationCommand;
}

export function subscribeToDisplayApplicationCommands(
  callback: (command: DisplayApplicationCommand) => void,
): () => void {
  const seenCommandIds = new Set<string>();
  const handleCommand = (value: unknown) => {
    const command = parseDisplayApplicationCommand(value);
    if (!command || seenCommandIds.has(command.commandId)) {
      return;
    }
    if (seenCommandIds.size >= 256) seenCommandIds.delete(seenCommandIds.values().next().value!);
    seenCommandIds.add(command.commandId);
    callback(command);
  };

  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(COMMAND_CHANNEL_NAME) : null;
  channel?.addEventListener('message', (event) => handleCommand(event.data));

  const handleStorage = (event: StorageEvent) => {
    if (!event.key?.startsWith(COMMAND_STORAGE_PREFIX) || !event.newValue) {
      return;
    }
    try {
      handleCommand(JSON.parse(event.newValue));
    } catch {
    }
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    channel?.close();
    window.removeEventListener('storage', handleStorage);
  };
}
