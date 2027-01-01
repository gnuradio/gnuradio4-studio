<!-- SPDX-License-Identifier: MIT -->

# GNU Radio Studio extension SDK

## Application panels and custom editors

For schema 3, Studio API 1.7 and SDK 1.7.0-beta.1, start with [Panel bindings and controls](EXTENSIONS.md).
The existing package name carries plotting, snapshot widgets and the new framework-independent extension API.
The examples below use the earlier visualization schemas. Schema 2 only has the producer-local context.



## Visualization API 1.3

The SDK supplies TypeScript declarations for trusted out-of-tree (OOT)
snapshot widgets. Use a type-only import from `@gnuradio/studio-sdk`
and compile each entry as a self-contained `.mjs` file.

Create a standalone SDK tarball with
`npm ci && npm pack ./sdk` in a Studio checkout. From your independent Node project
run `npm install --save-dev /path/to/gnuradio-studio-sdk-1.7.0-beta.1.tgz`.
For schema 3 use [panel-manifest.schema.json](panel-manifest.schema.json). The tarball includes `index.d.ts`, `manifest.schema.json`, `index.schema.json`,
a `@gnuradio/studio-sdk/mock-host` entry for local tests and
the `gr4-approve-visualization` helper.

Use manifest schema 2 and Studio API 1.1. Bind to an exact reflected block
type and declare supported transport, wire encoding and payload format
combinations. Widgets receive frames from compatible managed session streams.
For example, the
`StudioPowerSpectrumSink<float32>` format `dataset-xy-json-v1` is JSON
over HTTP polling and binary over WebSocket. Ordered Studio audio uses
dedicated playback outside the widget host.

Export a synchronous `mount(root, context, initial)` that returns `update`
and `destroy` methods. Use `context.subscribe` to receive JSON, binary or text
frames and release the subscription during cleanup. Check the cancellation
signals before applying asynchronous results. `update` receives the complete
panel state, including size, theme, visibility, connection and configuration.
Settings access is scoped to the running block and requires the manifest's
read or write declarations as well as eligible reflected fields.

Use Node 22 for the CLI, builds and tests. The CLI uses ESM JSON import
attributes. Use TypeScript 5.7 or newer with DOM types for the declarations
(generic typed arrays require 5.7). The tested compiler is 5.7.3.
The package root is types only. Runtime imports use the named subpaths below.

## Distribution

Treat prerelease builds as review artifacts until approved. For a public
prerelease use a distinct SDK version such as `1.7.0-beta.1` and an explicit
prerelease distribution tag such as `rc`. Reserve `1.7.0` and `latest` for
stable publication. This does not change the numeric widget manifest version.

Pack from a clean checkout with the repository lockfile. Record the source
commit, Node and npm versions and SHA-256 of the reviewed tarball. Never
replace published bytes under the same SDK version.

## Data and delivery

A mounted panel has at most **one managed source**. Multiple subscriptions
consume independent snapshots of that source. The host shares a socket or
poller, freezes JSON and gives each binary consumer its own buffer. A busy
callback has one replaceable pending frame. Use `receivedAt` (Unix milliseconds) for freshness.
`dropped` counts pending replacements since the last delivery to this subscription.
A producer sequence may count FFTs between publications. A sequence jump
alone cannot establish packet loss. Align multiple signals inside a producer
when a measurement needs a common clock.

Use the dependency-free `@gnuradio/studio-sdk/data` entry.

- `decodeScalar(frame.value)` returns readings or an empty list before the
  first measurement. Null, missing or non-finite samples throw.
- `decodeXY(frame.value, 'dataset-xy-json-v1')` returns ordered Float64 columns
  and optional axis and signal metadata. The default format is
  `series2d-xy-json-v1`. Pair order is preserved, including unordered scatter.
- `decodeSpectrum(frame.bytes)` checks the 44-byte spectrum header, shape,
  sequence and finite samples. `spectrumAxis(snapshot)` returns Float64 Hz
  coordinates. The power unit is unknown on this binary wire. Never apply a
  setting read back after publication to label those samples.
- `decodeWaterfall(frame.bytes)` reads complete `waterfall-spectrum-binary-v1`
  frames. Leading padding is masked with NaN. The sample interval between rows
  is `rowSeconds`. Spectrum and full waterfall arrays may borrow the frame.
  Treat their buffers as immutable while displaying them.

For another format, decode `Frame` directly. Use an independent versioned
payload ID. Catch recoverable sample errors inside the callback, clear old
measurements, and call `report('warning', message)`. Clear the report with an
empty message on recovery. An uncaught failure tears down the widget. Check
`connection` and optional `connectionReason` on updates. Retry a transient
failure by reopening the panel. For failed imports, fix the package, review
and reapprove changed bytes and reload Studio to clear cached evaluation.

## Compatibility

| Version | Meaning |
| --- | --- |
| SDK 1.7.0-beta.1 | Build-time definitions and optional libraries. Studio never imports the author's npm installation. |
| Enabled index 1 | One installed version per package ID. Save this file with reviewed packages to record exact digests. |
| Manifest 1 / 2 | Declarative spectrum mappings / executable widgets. Each has a distinct schema. |
| Schema 3 | Named bindings and explicitly associated editors. Use the validation export. |
| Studio API | Major 1. Require minMinor 0 for schema 1, 1 for schema 2 or 4 for schema 3. Declare 5 when using the editor additions. Unknown requirements are rejected. |
| Package x.y.z | Operator selects exact files. Reuse qualified binding and view IDs only for compatible meanings. Graph v2 stores IDs independently of installed versions. |
| Payload | Match transport, wire and format as one tuple. Use a new version for incompatible units, ordering or framing. |
| Widget config | Read old versions through synchronous `migrateConfig`, save the current version. A missing migration or a future version leaves the graph intact. Back up the graph before upgrading for rollback. |

## Optional plotting library

Use `/waterfall` for the raster renderer, palettes and related types without
installing or bundling uPlot. Install `uplot@^1.6.32` alongside the SDK to use
the full `/plotting` export, which also includes the waterfall.
The root declarations, mock host and approval tool work without this optional peer.
SDK package 1.3 uses the existing Studio host API 1.1. The library takes DOM
elements and numeric arrays. It has no framework, session or transport dependency.

```ts
import { createWaterfall } from '@gnuradio/studio-sdk/waterfall';

const plot = createWaterfall(element, { palette: 'viridis', range: [-120, 0] });
plot.resize(640, 300, devicePixelRatio);
plot.setFrame({ columns: 1024, rows: 256, values: matrix, frequencies: centers });
plot.appendRows(nextRows);
const sample = plot.sample(5, 255);
plot.destroy();
```

- `setFrame` replaces the whole matrix. Supply positive dimensions and row-major
  values, oldest row first. Intensities use float32. Optional frequency centers
  are double precision, one per column in display order. Each column occupies
  equal screen space. `sample(column, row)` returns its value and optional center.
  Non-finite samples are transparent. A frame range overrides the configured
  range for that frame and its subsequent rows.
- By default the waterfall copies the input. With `borrow: true`, keep submitted
  Float32 values and Float64 frequencies immutable until replacement or destruction.
  `appendRows` takes complete Float32 rows, copies them synchronously, discards
  the oldest rows and preserves the capacity. The first append detaches borrowed
  matrix storage. Borrowed frequencies remain live until replacement or
  destruction. Supply a new frame when tuning, shape or history changes.
  Centers label bins, including irregularly spaced bins. The raster does
  not interpolate gaps or infer per-row timestamps. Keep any coverage and
  time metadata alongside the matrix and advance it by the same row count.
- `renderer` accepts `auto` (default), `canvas` or `webgl2` for waterfall, scatter
  and phosphor. Large matrices, incremental history and dense points can use
  WebGL 2. Small frames use Canvas automatically. The library reserves up to
  four GPU contexts per document and falls back to Canvas if unavailable,
  oversized or lost. Contexts are shared by budget across SDK bundles.
  A visible lost context holds its slot for restoration. Hidden documents
  and zero-size plot roots release slots. Visible plots retry on their next
  draw and replay the latest frame. Raster backing sizes are limited to
  8,192 pixels per side and approximately 16 megapixels.
- Palettes are `turbo`, `viridis` and `grayscale`. Use `paletteGradient`
  to display a matching color scale.

### Lines, scatter and phosphor

```ts
import { createLinePlot, createScatterPlot, createPhosphorPlot } from '@gnuradio/studio-sdk/plotting';
import 'uplot/dist/uPlot.min.css';

const options = { width: 640, height: 280 };
const line = createLinePlot(lineRoot, options);
const density = createPhosphorPlot(persistenceRoot, options, { decayMs: 900, intensity: 1.1 });
const points = createScatterPlot(xyRoot, options, { size: 4, alpha: 0.6, color: '#1876ce' });
line.setData([frequencies, power]);
density.setData([frequencies, power], true, timestampMs);
points.setData([real, imaginary]);
```

Width and height in CSS pixels suffice for one trace. For multiple lines,
pass `series: [{}, { label: 'A', stroke: 'blue' }, { label: 'B', stroke: 'red' }]`.
The options also accept uPlot styling, axes and hooks. The SDK selects the mode and
defaults to a numeric x axis. Lines use increasing x coordinates with one or
more aligned y series. Phosphor uses the first trace for persistence and
accepts an optional millisecond clock as the third `setData` argument.
Scatter accepts one unordered XY pair of columns. Use linear scales for
scatter and persistence. Keep RF coordinates in double precision.

All series plots borrow equal-length columns. Keep them immutable, including
during deferred draws, until a successful replacement or destruction.
For manual ranges, call `line.setData([frequencies, power], false)` followed
by `line.setRange('x', [lowHz, highHz])` and `line.setRange('y', [-120, 0])`.
Keep a `SeriesPlot` for data, range, size and lifetime. The returned
`UPlotSeriesPlot` adds advanced `chart` access for coordinates and uPlot hooks.
Only `PhosphorPlot` accepts a third argument for the monotonic decay clock.
When migrating from 1.2, change annotations that access `chart` from
`SeriesPlot` to `UPlotSeriesPlot` or keep the inferred factory return type.
Remove the third argument from line and scatter calls. Existing entry bundles can still run.
Use default orientation and direction for raster overlays. Invalid linear
scale assumptions now throw. Scatter reserves mode, cursor.dataIdx, paths,
points, values and stroke. Use #RRGGBB or #RRGGBBAA for point color.
Draw hooks run before the overlay, so avoid mutating chart data there. Keep data changes and cleanup on the SDK handle. Use `resize(width, height)` with
CSS pixels, and call `destroy()` on unmount. Deliver updates from the
application's own scheduling loop. uPlot may defer a draw to a microtask.
Include the uPlot stylesheet in your app or inline it into a self-contained
module that uses charts.

### Run the examples

Start with `scalar/widget.mts` for a channel readout or `iq/widget.mts`
for a fixed-range scatter plot. The latter uses a shadow root per instance
and bundles the uPlot stylesheet as text. The stylesheet stays inside the
widget. Shadow DOM is a styling boundary only. The standalone spectrum and
waterfall demonstrate the plotting primitives without Studio. From an empty project with the SDK installed,
run the following commands with Node 22.

```sh
npm install uplot@^1.6.32
npm install --save-dev esbuild@0.25.12 typescript@5.7.3
cp -r node_modules/@gnuradio/studio-sdk/examples .
cd examples
npx --offline tsc --strict --target ES2022 --module NodeNext --lib ES2022,DOM --outDir out test.mts iq/widget.mts
node out/test.mjs
node build.mjs
npx --offline gr4-approve-visualization --check dist/extensions org.gnuradio.scalar-example 1.0.0
```

The test imports the typed `/mock-host`. Pass overrides with `mockState()`
and use `publishOrThrow` to fail tests and destroy on rejection. The lower-level
`publish` returns settled results for deliberately testing failures. Inspect
each result. Fixtures simulate visibility, abort signals and frame ownership.
They omit scheduling, migration, host policy, persistence and reflection.
Test these in Studio with the installed package.

Open `dist/index.html` directly. The build also writes three bundled widgets
under `dist/extensions`. Preserve the SDK and dependency license banners
when minifying. Review final artifacts before hashing. After reviewing the files, run
`npx --offline gr4-approve-visualization dist/extensions org.gnuradio.waterfall-example 1.0.0`.
Use that extension root with Studio, open `studio-blocks-waterfall.gr4s`
and add **Viridis waterfall** to the waterfall producer. This widget uses
the producer's complete JSON snapshots. Incremental rows in the standalone
example come from its own input loop.

## Install and approve

Put the manifest and compiled entries in
`<extension-root>/<package-id>/<version>/`. The root contains the deployment's
`index.json`. Vite uses `GR4_STUDIO_EXTENSION_DIR`, installed Electron uses
`<prefix>/share/gr4-studio/extensions` plus `extensions` in its application
user data (profile entries take precedence by package ID), and static hosting serves
`studio-extensions/` beside the frontend entry page.

Review the package and run this command from the Node project with the SDK
installed, substituting your extension root, ID and version.

```sh
npx --offline gr4-approve-visualization /path/to/extensions org.example.widget 1.0.0
```

Use `--check` for read-only preflight against the bundled schemas and published
producer contracts. An unknown native type requires reflection in the running
host. Neither static checks nor approval run the entry, inspect dependency
behavior or guarantee runtime compatibility.

The helper creates or updates the enabled index with the schema 2 package
version and its manifest and module SHA-256 hashes. It preserves other package
entries. Review and reapprove changed files. Enable one version per package ID.
**Approve only trusted code.** Modules run with same-origin access in the
Studio renderer. They are not sandboxed. Hashes pin the reviewed manifest
and entry bytes. They do not authenticate the publisher or constrain what
the code can do. Review bundled dependencies and reject external code loads.
Protect the index and reload Studio after changing approvals. Use schema 1
for declarative bindings without executable extensions.

## Operational limits

The index and each manifest are limited to 64 KiB each. Each compiled entry
is limited to 4 MiB, including bundled code and assets. The index holds up
to 64 enabled packages. Each executable package can define up to 16
visualizations and 64 bindings. See the included schemas for identifier,
filename, contract and settings limits.

The host caps each received snapshot at 16 MiB by default. Studio operators
can set `VITE_STUDIO_WATERFALL_JSON_MAX_MIB=32` at build or development time
for `waterfall-spectrum-json-v1` WebSocket text and HTTP `application/json`
only. All other values select 16 MiB. Widgets and graphs cannot change the
limit. Parsed JSON container depth is limited to 64 below the root.
Each mounted widget can hold eight subscriptions,
and a shared stream can have 32 active consumers. Each active subscription
uses one slot. Snapshot delivery keeps the latest pending frame per consumer.

## Configuration limits

Studio validates values passed to `saveConfig` or `stageSettings` and
checks saved values before migration and the migrated values before mount.

- Start with a JSON object. Values can contain plain objects, arrays,
  strings, finite numbers, booleans and null.
- Use at most 2,048 values, including the root, containers and leaves.
- Keep values at depth 16 or less, with the root at depth zero.
- Keep keys to 256 UTF-16 code units and strings to 16,384 UTF-16 code units.
  Avoid the forbidden keys `__proto__`, `constructor` and `prototype` at
  every depth.
- Keep the serialized object to 16,384 UTF-8 bytes, including keys,
  punctuation and escapes.

The SDK and its examples use the [MIT license](LICENSE). The Studio host
is distributed separately under GPL-3.0-or-later. The SDK has no Studio host
imports. Preserve the SDK notice in bundles and include the uPlot MIT notice
when bundling uPlot, as the standalone example does.

See [the panel guide](EXTENSIONS.md) for schema 3. The historical package name remains valid for existing builds.

## Package transition for 1.5

Use the single extension SDK in the install command above for plotting, controls and editors. Change the npm import and local tarball path together, refresh the lockfile and rebuild the self-contained module. Preserve saved manifest IDs, panel names, binding keys and configuration migrations. Deploy new bytes under a new extension version. Review and explicitly approve those bytes. Existing graph files and previously approved bundles resolve by extension and panel ID. A settings-only author can install the archive alone. Optional plotting and compiler peers can be added separately.

## Mock contract

The mock binding is a deterministic author fixture. A write resolves when the mock accepts the value. Call apply to advance the simulated block. Pass an explicit normalized value to model native rounding. The mock stores the supplied JSON value verbatim. Native reflection, grouped runtime dispatch, block-wide admission limits and cross-handle arbitration require a host fixture. Disconnect expires delayed operations. Reconnect supplies a fresh effective value. Dispose the observer or the mock mount on teardown. Validate native ranges, unsafe integer input and signedness with the real catalog.
