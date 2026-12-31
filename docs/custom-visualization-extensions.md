# Build a custom Studio visualization

Build an out-of-tree (OOT) widget as a JavaScript module and manifest. Install
it into an existing Studio deployment to add a view to a Studio producer or
display data from your own GR4 plugin. To use Studio's built-in spectrum and
phosphor views with your own producer, follow the [declarative guide](declarative-visualization-extensions.md).

## SDK

Get the MIT-licensed `@gnuradio/studio-sdk` tarball from the
Studio release assets when attached, or run `npm ci && npm pack ./sdk` in a Studio checkout. The
SDK works independently of the web ZIP. From your Node project, install the
tarball as a development dependency.

```sh
npm install --save-dev /path/to/gnuradio-studio-sdk-1.5.0-beta.2.tgz
```

The [SDK README](../sdk/README.md) describes the public API and tools.
Use a type-only import and compile each entry to a self-contained `.mjs`
file. Bundle runtime JavaScript dependencies and inline any resources
the entry needs. Package the compiled entries with the manifest.

The optional [plotting library](../sdk/README.md#optional-plotting-library)
provides the same charts and raster renderers as the built-in panels.
The [waterfall example](../sdk/examples/waterfall.mts) shows how to subscribe
and draw a full snapshot in an independently bundled module.

Each panel has a single managed source. Subscriptions to the same source
share ingress and may independently coalesce intermediate updates. Multi-input
alignment belongs in a producer. A widget must be able to resume from a single
complete snapshot after hiding or reconnecting.

Start with the [scalar readout](../sdk/examples/scalar/widget.mts) or
[isolated uPlot widget](../sdk/examples/iq/widget.mts). The
[tarball walkthrough](../sdk/README.md#run-the-examples) builds and tests
these outside Studio. Use a shadow root or scope all selectors to a unique
widget container. Bundling a stylesheet into a document-level style tag
can change other widgets. Keep borrowed data immutable until replacement.
See [compatibility](../sdk/README.md#compatibility) before evolving an ID.

## Use an existing Studio producer

Build only the frontend module and manifest. The
[standalone spectrum peak example](../qualification/spectrum-peak/README.md)
uses the installed `gr::studio::StudioPowerSpectrumSink<float32>` directly.
Set `blockType` to the exact reflected ID and list the supported subset of
its published transport, wire and payload format combinations. For spectrum,
use `dataset-xy-json-v1` with `http_poll` and `json`, or `websocket` and
`binary`. See the [Studio payload contracts](studio-blocks-payload-contracts.md)
for frame layouts. Each custom view has package-qualified identities and
uses the node's saved stream contract. Built-in and custom panels on that
stream share the same poller or WebSocket.

After [installation](#install-and-approve), open a graph with the producer.
In **Design** → **Instrument Library** → **Visualizations**, select the view and its block, then
click **Add visualization**. Save the `.gr4s` graph to retain the view selection.

## Add a native producer

For a new producer, install a GR4 plugin with an exact reflected block type
and writable `transport` and `endpoint` settings. The Control Plane allocates
the managed route. Start and stop publishing with the block. Bound the
native frame size and publication cadence. The [constellation-density example](../qualification/constellation-density/README.md)
shows an independent native plugin with a binary payload, widget and live
settings. Use a [native-backed deployment](#deployment) for the plugin.

## Manifest

Use manifest schema 2 with Studio API `{ "major": 1, "minMinor": 1 }`.
Use a lowercase reverse-DNS package ID and numeric `MAJOR.MINOR.PATCH`
version. Keep local binding and visualization IDs stable across compatible
releases. Studio qualifies them as `<package-id>/<local-id>` in saved panels.
Validate the manifest with the SDK's `manifest.schema.json`. This example
declares one binding of the constellation-density widget.

```json
{
  "schemaVersion": 2,
  "id": "org.gnuradio.density",
  "version": "1.0.0",
  "studioApi": { "major": 1, "minMinor": 1 },
  "visualizations": [
    { "id": "density", "title": "Constellation density", "entry": "density.mjs", "configVersion": 1 }
  ],
  "bindings": [
    {
      "id": "density",
      "blockType": "gr::density::DensitySink<complex<float32>>",
      "visualization": "density",
      "contracts": [
        { "transport": "websocket", "wire": "binary", "payloadFormat": "org.gnuradio.density.grid.v1" }
      ],
      "settings": { "read": ["integration_samples"], "write": ["integration_samples"] }
    }
  ]
}
```

List each supported transport once per binding and choose `binary`,
`text`, or `json` for its wire encoding. Reuse the published identifier for
a Studio snapshot format. For a new format use a versioned identifier
ending in `.vN`, for example `org.example.grid.v1`. Managed HTTP binary
producers return `application/octet-stream`. Widgets validate domain data
and interpret its units. In particular, binary spectrum frames carry power
in the producer's configured units. See the [published payload contracts](studio-blocks-payload-contracts.md#published-snapshot-contracts).

The graph owns the accepted producer contracts. Frame delivery requires a
ready managed stream from the running session with the matching transport
and payload format. The saved contract and the binding must agree on the
wire encoding, and the host checks the received frame kind.

## Implement the entry

```ts
import type { VisualizationModule } from '@gnuradio/studio-sdk';

export const mount: VisualizationModule['mount'] = (root, context, initial) => {
  const output = document.createElement('output');
  root.append(output);
  const release = context.subscribe(frame => {
    output.textContent = frame.kind === 'binary' ? `Received ${frame.bytes.byteLength} bytes`
      : frame.kind === 'text' ? frame.text : JSON.stringify(frame.value);
  });
  const update = (state: typeof initial) => {
    root.style.color = state.theme.text;
  };
  update(initial);
  return { update, destroy() { release(); output.remove(); } };
};
```

Save this example as `widget.mts`. From the project with the SDK installed, run

```sh
npm install --save-dev typescript@~5.7.3
npx --offline tsc --strict --target ES2022 --module NodeNext --lib ES2022,DOM --outDir dist widget.mts
```

Put `dist/widget.mjs` beside the manifest in your package and set the
visualization's `entry` to `widget.mjs`.

Mount synchronously. Start any asynchronous initialization with the
mount signal and stop it on abort. Each mounted instance receives complete
state updates for size in CSS pixels, device pixel ratio, visibility,
theme, execution, connection, configuration and settings availability.
Return a synchronous `destroy` method that frees resources you created.
The host clears its child and cancels its subscriptions on teardown.

Frames carry receipt time, cancellation and the local drop count since
the previous delivery. Binary bytes belong to the receiving subscription.
Use typed views without expanding the data to arrays of JavaScript numbers.
JSON snapshots are shared read-only. Returning a promise holds that
consumer's delivery until the callback completes. The hub retains only
the latest pending frame during that promise. Use `reportSequence` to
report producer sequence numbers separately.

## Interactive settings and saved preferences

Inspect `context.block` for the exact bound type and available fields.
Check `state.canReadSettings` or `state.canWriteSettings` before enabling
controls. `readSettings()` only returns permitted reflected settings.
`stageSettings({ integration_samples: 8192 })` stages an eligible patch for
this execution and this block. Call `readSettings()` again to confirm
applied values. Studio can invalidate a stale operation. The Control
Plane can change executions between verification and accepting a write.
Studio applies no automatic retries or runtime-to-document copying.

Use `saveConfig(values)` to replace a panel's JSON preferences. Studio
applies these limits to saved preferences, to settings patches passed to
`stageSettings`, and to both the input and output of a migration.

- The root is a JSON object. Nested values may be plain objects, arrays,
  strings, finite numbers, booleans or null.
- Up to 2,048 values, counting the root, each nested object and array,
  and every leaf. Keys do not count as values.
- Maximum depth 16, with the root at depth zero.
- Keys may use up to 256 UTF-16 code units. The keys `__proto__`,
  `constructor` and `prototype` are forbidden at every depth.
- Strings may use up to 16,384 UTF-16 code units. The whole object may
  use up to 16,384 UTF-8 bytes after JSON serialization, including keys,
  punctuation and escapes.

Modules validate their own application schema. Export optional synchronous
`migrateConfig(fromVersion, original)` to upgrade older values. Studio
checks the saved values before invoking the migration and commits changes
once mount returns a valid instance. If mount calls `saveConfig` more than once,
Studio commits the last values. A failed migration, failed mount, or newer
saved version preserves the original record. A detached window can change
its own transient state. Persist document changes from the owning editor.
Duplicate panels start with an independent copy of the current values.

## Operational limits

| Resource | Limit |
| --- | --- |
| Enabled index and individual manifest | 64 KiB each |
| Compiled module entry | 4 MiB each, including bundled dependencies and inline resources |
| Received snapshot | 16 MiB per HTTP body or WebSocket message by default. Operators can enable [32 MiB for waterfall JSON](studio-blocks-payload-contracts.md#waterfall-json-size-limit). |
| Subscriptions | 8 per mounted widget |
| Consumers | 32 active subscriptions per shared snapshot stream |
| Enabled packages | 64, with one enabled version per package ID |
| Executable visualizations and bindings | 16 visualizations per executable package and 64 bindings per package |

Each active subscription uses one consumer slot, including multiple
subscriptions from a single panel. Snapshot delivery keeps the latest pending
frame for each consumer, so intermediate snapshots can be skipped. Studio
audio uses the dedicated ordered playback path. When the host parses JSON
frames, objects and arrays may be nested at most 64 levels below the root.

The catalog allows package IDs up to 96 characters, versions up to 32,
and local binding and visualization IDs up to 64. Entry filenames use
1–80 ASCII letters, digits, underscores or hyphens followed by `.mjs`.
An executable binding can declare up to three contracts, one each for
`http_snapshot`, `http_poll` and `websocket`. Settings declarations allow
up to 64 parameter names in each of `read` and `write`. The SDK schemas
describe field validation. Saved preferences and settings patches have
[separate limits](#interactive-settings-and-saved-preferences).

## Install and approve

Distribute the package ID and version directories with the reviewed
manifest and compiled entries. The deployment operator maintains the
**extension root**, the directory containing `index.json`. Install each version
at `<extension-root>/<package-id>/<version>/manifest.json` with the entries
beside it. Package IDs and versions in the paths must match the manifest.
The frontend serves these files under the `studio-extensions/` URL namespace.
Install any native plugin separately in the native runtime's plugin search
path, for example a prefix's `lib/gnuradio-4/plugins` directory exposed through
`GNURADIO4_PLUGIN_DIRECTORIES`.

From the external Node project with the SDK installed, review the manifest
and module bytes, then approve the executable package.

```sh
npx --offline gr4-approve-visualization /path/to/extensions org.gnuradio.density 1.0.0
```

The helper creates or updates `index.json` with the enabled version and
SHA-256 hashes of the manifest and entries under `approvedFiles`. It
replaces the entry for that package ID and preserves other enabled packages.
Review and reapprove any changed manifest or module. Install upgrades in
their own version directories, keeping existing versions available for
rollback. Copy the package files into the existing tree and update only
the relevant index entry. The index selects the active version.

Schema 1 packages use the [declarative index procedure](declarative-visualization-extensions.md#package-and-enable).
After installing a package with a new producer, add and connect the
reflected block in Studio. In **Design** → **Instrument Library** → **Visualizations**, select the view and block, review and accept the proposed stream contract, then run the graph.
Use **Add visualization** for additional compatible views on a saved stream.

To disable a package, keep its installed files and remove its row from
`enabled`, then reload Studio. An empty or missing index enables only
built-ins. Existing graphs keep their producer declarations, panel
selections and settings. Studio displays an unavailable panel for the
missing view. Restore the row, including its hashes for an executable
package, or reapprove a compatible version and reload to restore the view.

## Deployment

| Studio deployment | Extension root and index discovery | Producer runtime and configuration |
| --- | --- | --- |
| Vite with a native Control Plane | Set `GR4_STUDIO_EXTENSION_DIR` to the absolute directory containing `index.json`. Vite serves it at `/studio-extensions/index.json`. | Start the native Control Plane with its plugins and set `VITE_CONTROL_PLANE_BASE_URL` when starting Vite. Use `npm run dev` with `VITE_CONTROL_PLANE_TRANSPORT` unset or set to a value other than `wasm`. |
| Installed Electron Studio | Install and approve packages in `<prefix>/share/gr4-studio/extensions` or in `extensions` under Electron user data. Studio merges the two enabled indexes at `/studio-extensions/index.json`. A profile entry takes precedence for its entire package ID. Files and approvals always come from the same root. The combined limits are 64 entries and 64 KiB. Restart Studio to reload. | The local or remote native Control Plane loads plugins from its own search path. Select the backend with `GR4_STUDIO_BACKEND_MODE` and, for a remote runtime, `GR4_STUDIO_CONTROL_PLANE_BASE_URL`. |
| Static web frontend with a native Control Plane | Serve the index and packages at `studio-extensions/` relative to the frontend entry page. | Leave `VITE_CONTROL_PLANE_TRANSPORT` unset when running `npm run build:web`. Proxy same-origin `/api/` requests to the native Control Plane with the `/api` prefix stripped. Forward WebSocket upgrades for WebSocket streams. That runtime loads the native plugins. |
| Packaged WASM web ZIP | Serve the same page-relative `studio-extensions/` namespace alongside the packaged frontend. | The release build selects `VITE_CONTROL_PLANE_TRANSPORT=wasm` and executes producers available in the embedded runtime. Plugins installed on a separate native server are unavailable to it. |

The Vite backend URL configures the development proxy. Static native-backed
hosting needs its own API routing. A widget can attach to an existing
compatible producer available to the selected runtime, provided that runtime
exposes the managed stream.

For WASM snapshots, select `websocket` on a compatible Studio sink and
include its WebSocket contract in the binding. Studio reads these frames
in process. For example, the spectrum peak widget receives binary frames
from the embedded power spectrum sink. The current WASM control plane
returns HTTP 500 for managed `http_poll` and `http_snapshot` reads. Use a
native control plane for those transports or for native-only producers.

For WASM hosting, serve `.wasm` as `application/wasm` and set
`Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp`.

Keep the enabled index and files under the deployment operator's control.
For static hosting, use HTTPS or a secure loopback origin. Serve extension
JSON as `application/json` and modules as `text/javascript` or
`application/javascript`. Give missing assets real 404s and reject redirects
and symlinks in the extension tree. Keep the approved tree read-only for the
web process and publish the index after the package files. If you use a
Content Security Policy, allow Studio's verified `blob:` module imports.
Serve proxied runtime responses with data MIME types and `nosniff` headers.

Studio verifies the approved hashes and evaluates the verified module bytes.
Hashes identify bytes. Publisher trust comes from the operator's review.
Executable modules run inside Studio's renderer with the same-origin privileges
of other renderer scripts. They are not sandboxed. SDK permissions constrain
cooperating modules. Only approve trusted code and dependencies. Protect the
index and reload Studio to apply changes.
Enable schema 1 packages alone for a declarative-only deployment.

## Troubleshooting

- **View missing from Instrument Library:** Verify the enabled index, package paths,
  approved hashes and exact reflected block ID. Check that the selected
  transport, payload format and wire encoding match the saved stream contract.
- **Widget renders without frames:** Verify that the running session advertises
  a ready, compatible managed stream for the block. Some built-in views can
  use a legacy authored endpoint when the runtime omits stream descriptors.
  Executable widgets receive frames only through managed streams.
- **Producer missing from the catalog:** Check the selected runtime, its plugin
  search path and compatibility with the plugin's GR4 SDK.
- **Module fails to mount:** Check the panel error and browser console. Verify
  the approved bytes, JavaScript MIME type and required exports.
