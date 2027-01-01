export function normalizeBackendUrl(input) {
  if (!input) {
    return null;
  }

  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function parseLaunchArgs(
  argv,
  { defaultApp = false, environment = process.env } = {},
) {
  const args = argv.slice(defaultApp ? 2 : 1);
  const remoteIndex = args.findIndex((arg) => arg === '--remote' || arg.startsWith('--remote='));
  const localIndex = args.findIndex((arg) => arg === '--local');
  const envUrl = normalizeBackendUrl(environment.GR4_STUDIO_CONTROL_PLANE_BASE_URL);
  const backendMode = environment.GR4_STUDIO_BACKEND_MODE;

  if (localIndex !== -1 && remoteIndex === -1) {
    return { mode: 'local', remoteUrl: null, promptForRemote: false };
  }

  if (remoteIndex !== -1) {
    const token = args[remoteIndex];
    if (token.includes('=')) {
      const remoteUrl = normalizeBackendUrl(token.split('=', 2)[1]);
      return { mode: 'remote', remoteUrl, promptForRemote: !remoteUrl };
    }

    const next = args[remoteIndex + 1];
    if (next && !next.startsWith('-')) {
      const remoteUrl = normalizeBackendUrl(next);
      return { mode: 'remote', remoteUrl, promptForRemote: !remoteUrl };
    }

    return { mode: 'remote', remoteUrl: envUrl, promptForRemote: !envUrl };
  }

  if (backendMode === 'local') {
    return { mode: 'local', remoteUrl: null, promptForRemote: false };
  }

  if (backendMode === 'remote' || envUrl) {
    return { mode: 'remote', remoteUrl: envUrl, promptForRemote: !envUrl };
  }

  return { mode: 'local', remoteUrl: null, promptForRemote: false };
}

export function resolveDisplayApplicationUrl(mainStartUrl, launchId, bundled) {
  if (!mainStartUrl) {
    throw new Error('Studio has not finished opening its main window.');
  }

  const encodedLaunchId = encodeURIComponent(String(launchId));
  // The production renderer uses HashRouter even on the local HTTP server.
  if (bundled || mainStartUrl.startsWith('file:')) {
    const [base] = mainStartUrl.split('#', 1);
    return `${base}#/app-runtime/${encodedLaunchId}`;
  }

  return new URL(`/app-runtime/${encodedLaunchId}`, mainStartUrl).toString();
}

// A document is always an explicit operand. An application owns a private
// backend, even when an editor in the launching environment uses a remote URL.
export function parseDocumentArgs(argv, { defaultApp = false } = {}) {
  const args = argv.slice(defaultApp ? 2 : 1);
  const options = { application: false, fullscreen: false, variables: [] };
  const names = new Set();
  let file;
  for (let i = 0; i < args.length; ++i) {
    const arg = args[i];
    if (arg === '--remote' && /^https?:\/\//.test(args[i + 1])) { ++i; continue; }
    if (arg === '--app') options.application = true;
    else if (arg === '--fullscreen') options.fullscreen = true;
    else if (['--list-args', '--help', '-h'].includes(arg)) options.list = true;
    else if (arg === '--workspace' || arg.startsWith('--workspace=')) {
      const value = arg === '--workspace' ? args[++i] : arg.slice(12);
      if (!value || value.startsWith('--') || options.workspace) throw Error('Specify one workspace name or ID.');
      options.workspace = value;
    } else if (arg === '--set' || arg.startsWith('--set=')) {
      const value = arg === '--set' ? args[++i] : arg.slice(6);
      const split = value?.indexOf('=') ?? -1;
      if (split < 1 || value.startsWith('--')) throw Error('Use --set name=value.');
      const name = value.slice(0, split);
      if (names.has(name)) throw Error('Duplicate argument ' + name);
      names.add(name);
      options.variables.push([name, value.slice(split + 1)]);
    } else if (!arg.startsWith('-') && /\.gr4s$/i.test(arg)) {
      if (file) throw Error('Specify one .gr4s file.');
      file = arg;
    }
  }
  if (!options.application && (options.variables.length || options.workspace || options.fullscreen))
    throw Error('Use --app with --set, --workspace or --fullscreen.');
  if (!file && (options.application || options.list)) throw Error('Specify a .gr4s file.');
  if (options.application && args.some(a => a === '--remote' || a.startsWith('--remote=')))
    throw Error('Application mode requires a managed local backend.');
  return file ? { file, ...options } : null;
}
