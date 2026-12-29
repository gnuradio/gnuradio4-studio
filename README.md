# gr4-studio

`gr4-studio` is a browser and desktop Studio environment for GNU Radio 4. It is focused on building flowgraphs, running them through the GR4 control plane, and turning those running graphs into live applications.

Studio is currently built around three main workflows:

- Design a GR4 flowgraph visually.
- Arrange live plots, controls, and displays into an application workspace.
- Run the graph and interact with live block parameters and graph variables.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and the required
DCO signoff.

## What You Can Do

- Browse reflected GR4 blocks and place them on a graph canvas.
- Edit block parameters, graph variables, notes, and virtual routing blocks.
- Save and open `.gr4s` Studio documents.
- Run, stop, restart, link, and delete runtime sessions.
- Build application layouts with live panels and control widgets.
- Open application views in-app, in a new tab, or in a popout window.
- Use live visualization panels for time series, XY data, power spectra, phosphor spectra, waterfall plots, images, and audio.
- Adjust running block parameters and variable-backed controls while keeping saved graph defaults intact.

## Upgrading existing graphs

Build native and WebAssembly SDKs from the same [Core #291](https://github.com/gnuradio/gnuradio4-core/pull/291)
and [Blocks #255](https://github.com/gnuradio/gnuradio4-blocks/pull/255) revisions. Use the algorithm headers shipped in Blocks. The archived
standalone Library can leave incompatible headers in the prefix.
Rebuild the host, plugins, Studio sinks and [Control Plane #68](https://github.com/gnuradio/gnuradio4-control-plane/pull/68)
with ABI 20. ABI 19 lacks declaration lookup. Older sinks use `gr::Visible`,
which Core removes. Use a clean plugin directory and verify that the catalog
lists `StudioSeriesSink` before switching SDKs.

Studio saves node positions and dashboard layout in the document. Offline edits
retain settings, including `ui_constraints`. When exporting to the runtime,
Studio omits this legacy layout parameter only when block details confirm that
the block or recipe does not declare it.

Studio uses the declared sizing setting and evaluated graph values for both
the canvas and Inspector. An omitted setting may inherit the catalog prediction.
Zero produces no handles. An unresolved count produces a disabled placeholder.
Arrays use indexed names even for a single element. Saved wires keep their
indices when a collection shrinks and become usable again when it grows.
Connected indices above the first 16 remain visible.

Graph edits set values for the next submission. The live Inspector and control
panels write to the verified execution. Use **Apply to graph** to copy editable
values back into the document. Live variable changes propagate only to eligible
expressions. Detached displays follow the same write restrictions.

A writable setting with no update policy is live. Read-only, stopped-only and
topology settings cannot be changed during execution. Missing setting metadata
or an unknown policy also disables live writes. The Advanced tab groups fields
for presentation. It does not determine write access. Use decimal text for
64-bit integers and quote large integers inside JSON lists.

## Included Studio Blocks

This repository includes first-party Studio-compatible GR4 blocks under `blocks/studio`, including:

- series and 2D series sinks
- dataset, power-spectrum, and waterfall sinks
- scalar/status latest-value sinks
- audio playback sink
- image sink

These are real GR4 blocks, not frontend-only stand-ins. They expose data through block-owned interfaces, and Studio binds live panels to those interfaces when a graph is running.

## Screenshots

<p align="center">
  <img src="public/studio-screenshot-1.png" alt="gr4-studio graph designer"><br>
  <em>Studio graph design surface</em>
</p>

<p align="center">
  <img src="public/studio-screenshot-2.png" alt="gr4-studio application runtime"><br>
  <em>Studio application runtime surface</em>
</p>

## Run

### Web Development

1. `npm install`
2. `npm run dev`
3. Open `http://localhost:5173`

The control-plane base URL defaults to `http://localhost:8080`. Override it with:

```env
VITE_CONTROL_PLANE_BASE_URL=http://localhost:8080
```

### Desktop Launcher

1. `npm install`
2. `GR4_PREFIX_PATH=/path/to/prefix npm run build`
3. Run `/path/to/prefix/bin/gr4-studio`

Launch modes:

- `gr4-studio` starts a local `gr4cp_server`
- `gr4-studio --remote http://host:8080` connects to a remote control plane
- `gr4-studio --remote` prompts for a remote endpoint
- `GR4_STUDIO_CONTROL_PLANE_BASE_URL=http://host:8080 gr4-studio` selects remote mode
- `gr4-studio --help` lists the launch options

In local mode the launcher stops immediately and prints the backend log if
`gr4cp_server` exits during startup. Studio keeps the startup screen visible
until `GET /blocks` returns a valid catalog; a health-only response does not
unlock the canvas. The launcher reserves an available loopback port for each
run and passes its exact URL to Studio, so an unrelated service on port 8080
does not interfere with local mode.

The desktop install contains its pinned Electron runtime; it does not download
Electron with `npx` when launched. On Ubuntu systems that restrict unprivileged
user namespaces through AppArmor, install the generated profile once for each
install prefix:

```bash
/path/to/prefix/bin/gr4-studio-sandbox-setup
```

The command uses `sudo` to install and load a narrowly scoped profile for the
installed Electron executable. Check the exact executable and profile with
`gr4-studio-sandbox-setup --status`. The launcher checks the installed policy
instead of trusting an installation marker, and checks loaded policy when
AppArmor exposes it to the current user. If loaded policy is not readable, it
reports that limitation and lets Electron attempt sandbox startup. Re-running
the setup command reloads the profile. Reinstall Studio after moving its prefix
to regenerate the path-specific profile. AppArmor and its system-wide
user-namespace restriction can remain enabled.

Remove the profile with
`gr4-studio-sandbox-setup --remove`. Do not make `--no-sandbox` part of a normal
launcher configuration; Electron documents that option as testing-only.

#### Upgrading a source install

Earlier builds installed the shared Studio blocks plugin directly into
`<libdir>`; it now installs into `<libdir>/gnuradio-4/plugins`, next to the
static plugin and the gnuradio4-blocks plugins. Reinstalling into the same
prefix does not remove the old copy, and the launcher searches both
directories. If the old copy was built against an incompatible ABI,
`gr4cp_server` exits before it serves the block catalog, even though the new
plugin loads.

If you're upgrading a source install in the same prefix, install the new build,
then verify that `<libdir>/gnuradio-4/plugins/libGr4StudioBlocksPlugin.so`
exists. Remove the obsolete `<libdir>/libGr4StudioBlocksPlugin.so` before
restarting Studio. Use the libdir configured for your build (for example
`lib` or `lib64`), or install into a fresh prefix instead.

Package upgrades should remove the obsolete file the package owns. In either
case, verify the upgrade by starting Studio in local mode and confirming that
the block catalog includes the Studio Series Sink.

### Linux application icon

The installer writes `share/applications/gr4-studio.desktop` with the GR4 logo
and an identity matching Electron's windows. For a custom install prefix,
register it with your desktop session (no sudo needed):

```sh
/path/to/prefix/bin/gr4-studio-desktop-setup
```

Restart Studio, launch **GNU Radio 4 Studio** from the applications menu, and
pin that entry to the dock. Remove an old generic Electron favorite if one was
previously pinned. The registration remains valid across rebuilds at the same
prefix; rerun it after moving or switching prefixes. Use
`gr4-studio-desktop-setup --remove` to remove this prefix's user registration.

### Desktop menus and workspace

Electron uses native File, Edit, View, Run, Window, and Help menus. The document
name and unsaved indicator appear in the native window title; graph tabs and the
workspace toolbar sit directly below the menus. Connection status, Sessions,
and the managed backend Console share a compact bottom bar. The browser keeps
its header, File menu, and file upload/download fallback.

Native menus, toolbar controls, and shortcuts use the same command handlers and
availability checks. File operations use native dialogs in Electron. The renderer
uses opaque file handles for file access. Save writes to the
selected file; Save As selects a new backing file. Closing a dirty tab prompts
to save; cancelling an application close keeps the backend running.

**File → Open Recent** lists the last 10 successfully opened or saved-as documents,
newest first, in Electron's native menu and the browser/WASM File menu. Select a
filename to open it in a new tab; existing unsaved tabs stay open. **Clear Recent**
forgets the list. **Manage Recent…** opens a dialog with **Locate** to select a
moved file and **Remove** to forget one entry. These actions never delete document
files. Upload-only browser entries show **Select file again…** in the submenu.

Electron stores paths in `state/recent-documents.json` under its per-user
application-data directory (normally `~/.config/gr4-studio` on Linux), shared
across backend connections. Browser history lives in IndexedDB for the current
site address and browser profile. Supported browsers retain file handles and may
ask for permission again when reopening. Upload-only browsers remember file
metadata and show **Select file again…**. Downloads are not added until opened,
because the browser cannot confirm their saved location. History stores no
document snapshots; clearing browser site data clears browser history. If browser
storage is unavailable, Studio reports that history is limited to the page session.

Studio also restores the open graph tabs, their order, the selected tab, and
unsaved edits (including untitled graphs) when reopened. Recovery copies are
separate from Open Recent and from the original `.gr4s` files; a recovery
checkpoint does not save edits to those files. Restored edits keep their unsaved
indicator. Closing a graph tab removes it from the next recovery checkpoint.

Electron keeps recovery in `state/workspace.json` under its application-data
directory, so it survives changes to the local UI port or backend connection.
Browser and WASM builds use IndexedDB for the current site address and browser
profile. Clearing site data removes their recovery copies. Browser file handles
are retained where supported; Save may need permission again. Uploaded files and
missing desktop files can still recover their contents, with Save As used when
the original file is unavailable. Studio reports a warning if recovery storage
cannot be read or written.

Recovery restores the last editor contents, including graph layout, variables,
and display configuration. It does not reload external file changes, restore
undo/redo history, reconnect runtime sessions, or run graphs automatically.
Multiple browser windows at the same site share the last written recovery copy.

To repeat the browser and Electron restart and recent-menu checks, start `npm run dev`, then run
`node scripts/workspace-recovery-acceptance.mjs` in another terminal. Set
`STUDIO_URL` or `CHROME_PATH` if needed. The checks use temporary profiles and
files, and require Chrome plus a display for Electron.

- `Ctrl/Cmd+N`, `O`, `S`, and `Shift+S`: new, open, save, and save as.
- `Ctrl/Cmd+W`: close the active tab when more than one is open.
- `Ctrl/Cmd+1` through `4`: graph, variables, layout, and in-app display.
- `F5` / `Shift+F5`: run/resume and stop.
- `Ctrl/Cmd+J`: toggle the local backend console.
- `Ctrl/Cmd+0`: fit the graph; `Ctrl/Cmd+=` / `-`: canvas zoom.

Drag empty canvas to select blocks, middle-drag to pan, and Ctrl+wheel to zoom.
Right-click blocks or the canvas for editing actions and properties.

Use **Appearance** to import a custom color theme. The [theme authoring guide](docs/theme-system.md) includes the file format, supported colors, and an example.

Use Ctrl/Cmd+C and Ctrl/Cmd+V to copy selected blocks and their internal
connections within a flowgraph or between Studio tabs. Rotation applies to the
selected group. Text fields keep normal editing shortcuts; graph undo/redo is
not yet available.

For local desktop development, use:

```bash
npm run desktop:dev
```

For a browser-only production bundle, use:

```bash
npm run build:web
```

### Docker Development

```bash
docker compose -f docker-compose.dev.yml up --build
```

Docker development uses `VITE_CONTROL_PLANE_BASE_URL=http://host.docker.internal:8080`.

With Docker Engine on Linux, a control plane that listens on `127.0.0.1` alone does not answer the container. In the control plane's checkout, start it on the address of Docker's default bridge (`docker0`), which is `172.17.0.1` unless Docker is configured otherwise:

```bash
GR4CP_HOST=172.17.0.1 ./build/gr4cp_server
```

The server then does not answer on `127.0.0.1`. `GR4CP_HOST=0.0.0.0` serves both, and every machine that can reach this one.

## Example Flowgraphs

Example flowgraphs live in `examples`, including an FM Radio demodulator.  More to come as more blocks are supported in `gnuradio4`.

## Current Status

Studio is an active prototype. The graph editor, runtime session workflow, application layout surface, live plots, audio playback path, and runtime controls are functional, but the control-plane contract is intentionally small and still evolving.

Some behavior is deliberately runtime-local:

- Graph edits are local until Run submits a snapshot.
- Running sessions can drift from the current editor state after more graph edits.
- Live variable overrides apply to the running session and are cleared when that session is replaced or deleted.
- Existing documents may contain older fields that are ignored by current live bindings.

## License And Copyright

This project is licensed under the GNU General Public License v3.0 or later (GPL-3.0-or-later).

Unless otherwise noted: SPDX-License-Identifier: GPL-3.0-or-later

The `blocks/` directory is licensed separately under the MIT License. See `blocks/LICENSE`.

Copyright (C) Josh Morman, Altio Labs, LLC

See `LICENSE` for the GPL-3.0-or-later license text and `blocks/LICENSE` for the MIT license text that applies to `blocks/`.
