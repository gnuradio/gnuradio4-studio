# gr4-studio

> **Instruments and applications preview**
> [Try the two hardware-free demos and build the preview on macOS](docs/preview.md).
> Use the pinned Control Plane revision in the guide for live controls.

`gr4-studio` is a browser and desktop Studio environment for GNU Radio 4. It is focused on building flowgraphs, running them through the GR4 control plane, and turning those running graphs into live applications.

Studio supports three main workflows.

- Design a GR4 flowgraph visually.
- Arrange live plots, controls, and displays into an application workspace.
- Run the graph and interact with live block parameters and graph variables.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and the required
DCO signoff.

## What You Can Do

- Browse reflected GR4 blocks and place them on a graph canvas.
- Edit block parameters, graph variables, notes, and virtual routing blocks.
- Open and save `.gr4s` documents in the `gr4-studio.graph` version 2 format.
- Run, stop, restart, link, and delete runtime sessions.
- Build application layouts with live panels and control widgets.
- Open application views in-app, in a new tab, or in a popout window.
- Use live visualization panels for time series, XY data, power spectra, phosphor spectra, waterfall plots, images, and audio.
- Adjust running block parameters and variable-backed controls while keeping saved graph defaults intact.

## Upgrading existing graphs

Build Core, Blocks, Control Plane, Studio sinks and native extensions together
in a clean prefix. The reviewed stack uses plugin ABI 21. Rebuild consumers
of the inline headers even when the ABI number matches. The waterfall sink
layout changed with optional incremental delivery, which defaults to off.
Use the algorithm headers shipped in Blocks and check that the catalog lists
`StudioSeriesSink` before switching SDKs.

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

## Upgrading saved graphs

Studio opens and saves version 2 `.gr4s` files. Version 1 inferred panels
from sink types. Version 2 records producer contracts on nodes and view IDs
on panels so that several views can share a producer or a graph can run
without panels. Changing the version number alone loses those associations.

Open a version 1 file normally. Studio validates the upgrade and opens an
unsaved copy named `<name>-v2.gr4s`. Save opens Save As or downloads a copy.
The original file is unchanged. Conversion preserves the original block
type IDs. Renamed or missing plugins may need separate updates.

For an offline conversion, use a source checkout with Node.js 22.

```sh
npm ci
npm run migrate:graph -- old.gr4s converted.gr4s
```

The converter requires a new output path. It restores implicit built-in
panels, preserves authored panels and controls, and validates the result
before writing. Keep the original for older Studio releases. If a panel has
no matching built-in for its exact block type and kind, repair or remove
that panel in the old version first. Recreate that view in Studio after
conversion. The converter never loads extensions or submits a graph.

## Included Studio Blocks

This repository includes first-party Studio-compatible GR4 blocks under `blocks/studio`, including:

- series and 2D series sinks
- dataset, power-spectrum, and waterfall sinks
- scalar/status latest-value sinks
- audio playback sink
- image sink

These are real GR4 blocks, not frontend-only stand-ins. They expose data through block-owned interfaces, and Studio binds live panels to those interfaces when a graph is running.

## External Visualization Extensions

Develop and install supported out-of-tree (OOT) visualizations without
rebuilding Studio. A producer can feed multiple compatible panels, and
visualization packages are installed separately from saved graphs.

| Goal | Native plugin required | Custom JavaScript required | Developer guide | Working example |
| --- | --- | --- | --- | --- |
| Add a custom widget to an existing Studio producer | No additional plugin | Yes | [Custom visualizations](docs/custom-visualization-extensions.md#use-an-existing-studio-producer) | [Spectrum peak](qualification/spectrum-peak/README.md) |
| Use an existing Studio view with a custom native producer | Yes | No | [Declarative visualizations](docs/declarative-visualization-extensions.md) | [Declarative spectrum](qualification/declarative-spectrum/README.md) |
| Pair a custom native producer with a custom widget | Yes | Yes | [Custom visualizations](docs/custom-visualization-extensions.md#add-a-native-producer) | [Constellation density](qualification/constellation-density/README.md) |

For interactive block editors, named controls, SDK packaging and operator approval, start with the
[extension guide](DEVELOPER_GUIDE.md), [public SDK](PUBLIC_SDK.md), [architecture](ARCHITECTURE.md)
and [control service](CONTROL_SERVICE.md). See [graph migration](MIGRATION.md) before upgrading live installations.

See the [Visualization SDK](sdk/README.md) and [published payload contracts](docs/studio-blocks-payload-contracts.md).
Native plugins require a native-backed Studio deployment. The packaged web ZIP
uses an embedded WASM runtime with its own block catalog. See the [deployment options](docs/custom-visualization-extensions.md#deployment).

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

Studio accepts snapshots up to 16 MiB by default. For larger JSON waterfalls,
set `VITE_STUDIO_WATERFALL_JSON_MAX_MIB=32` before starting Vite or building
Studio. See the [waterfall limits](docs/studio-blocks-payload-contracts.md#waterfall-spectrum-contract)
for supported transports and memory costs.

### WASM web build

Build Studio blocks and the control plane with the same Emscripten SDK as
the [WASM workflow](.github/workflows/wasm-build.yml). From a Studio checkout
after `npm ci`, stage the matching `gr4cp_wasm.mjs` and `gr4cp_wasm.wasm` pair
from the control-plane build directory. This replaces any previously staged pair.

```sh
npm run sync:wasm -- /path/to/build-control-plane
VITE_CONTROL_PLANE_TRANSPORT=wasm npm run build:web
cp scripts/serve.py dist/
python3 dist/serve.py
```

Open `http://127.0.0.1:8000`. For development, run `npm run dev:wasm` after
staging the files. The embedded catalog must include the producer used by
each visualization. Select `websocket` for the in-process snapshot bridge.
Managed HTTP streams require a native control plane.
See [extension deployment](docs/custom-visualization-extensions.md#deployment)
for the static hosting requirements.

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

#### Run a graph as a desktop application

From a Studio checkout with the installed launcher on your path, try the included AM sidebands example.

```sh
gr4-studio examples/studio-blocks-sidebands.gr4s --app
```

A bare `.gr4s` path opens the editor stopped. With `--app`, Studio opens one instrument window
and starts the saved graph on a private local backend. Use trusted graphs because startup can
open the devices named in the document. An inherited remote endpoint is ignored and an explicit
`--remote` is rejected. The graph's saved display mode still applies to ordinary editor runs.

Use the saved workspace tabs or select a board by name or ID at startup. Add `--fullscreen` for
a presentation. In **Variables**, select **App argument** for each literal that callers can
override and save the document. The following commands assume a board called Performance
and a public numeric variable called gain_db.

```sh
gr4-studio guitar.gr4s --help
gr4-studio guitar.gr4s --list-args
gr4-studio guitar.gr4s --app --workspace Performance --fullscreen --set gain_db=-9
```

Repeat `--set name=value` for other inputs. Numbers must be finite, booleans use `true` or
`false`, and strings are data. A variable's optional `argument` object can provide `description`,
`unit`, numeric `minimum` and `maximum`, or typed `choices`. Launch overrides and live edits
stay in memory. **Stop** ends execution and keeps the window open. **Start** uses retained
variable edits and confirmed, editable literal settings. Close the window to end the local
session and backend. A fresh launch loads the saved values again.

The desktop **File** menu offers three ways to use a saved graph.

- **Run as Application** starts a separate instance using the editor's runtime and profile.
  Stop an active editor run first. Closing the editor leaves the separate application running.
- **Create Application Shortcut…** follows the original file. Keep the file at its saved path.
- **Export Application…** copies the saved graph and a versioned dependency manifest.
  Review the graph for private paths or device settings before sharing it.

Choose a new name for each shortcut or export. On macOS open the resulting `.app` from
Finder. On Linux run `Launch` inside the `.gr4app` folder. Both require a compatible installed
Studio, the referenced native blocks, approved visualizations and any external files.
The launcher tries the creating SDK first, then `gr4-studio` on the launcher's path.
Custom device setup, private environment variables and extension approvals stay on the host.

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

Studio upgrades version 1 tabs and any previously archived version 1 drafts
when it restores the workspace. Recovered drafts appear after the existing
tabs and keep the current tab selected. Save the unsaved v2 copies to keep
them as files. The next successful checkpoint replaces converted drafts
with v2 tabs. If an upgrade fails, expand **Download unrestored graphs**
to download the original text. If a checkpoint write fails, the previous
checkpoint stays in place. Save current edits manually before closing.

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

## Example Flowgraphs

Run any of the [six signal processing examples](examples/README.md) without
hardware. The FM radio example requires an SDR.

## Graph Edits and Running Sessions

Studio is an active prototype. The graph editor, runtime session workflow, application layout surface, live plots, audio playback path, and runtime controls are functional, but the control-plane contract is intentionally small and still evolving.

Some behavior is deliberately runtime-local:

- Graph edits are local until Run submits a snapshot.
- Running sessions can drift from the current editor state after more graph edits.
- Live variable overrides apply to the running session and are cleared when that session is replaced or deleted.
- Existing documents may contain older fields that are ignored by current live bindings.

## License And Copyright

The Studio application is licensed under the GNU General Public License v3.0 or later (`GPL-3.0-or-later`). See [LICENSE](LICENSE).

The `blocks/` and `sdk/` directories are licensed separately under MIT. See [blocks/LICENSE](blocks/LICENSE) and [sdk/LICENSE](sdk/LICENSE).

The web and desktop builds include `LICENSE.txt` and `visualization-notices.txt`.
Keep these files with the distribution. The release web ZIP includes the
embedded runtime. The separate MIT SDK 1.3.0 tarball targets Studio API 1.1.

Copyright (C) Josh Morman, Altio Labs, LLC
