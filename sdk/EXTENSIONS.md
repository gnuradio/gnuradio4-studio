# Studio panels and block editors · API 1.7 preview

Use the MIT package with Node 22. The browser receives a self-contained ES module. No framework or Studio installation is needed to develop, validate, compose or mock it. For executable schema 3 use this SDK prerelease, a host implementing Studio API 1.7 and the conditional staging Control Plane. Desktop distributions must bundle the matching runtime. Use the installed Studio's reflected type IDs and parameter names.

## Schema 3 reference

For this package use `studioApi: { "major": 1, "minMinor": 7 }`. Hosts also load existing 1.4, 1.5 and 1.6 manifests. Mark optional external meters explicitly in Layout Editor if the block does not publish a matching stream. A panel using block-owned measurements or grouped writes requires 1.5. Start with [the schema](panel-manifest.schema.json) and [the typed example](examples/channel.mts). Run the packed validation entry as well. It checks dependent bounds, uniqueness of panel IDs and the minor version gate. The schema checks structure. The reflection and execution checks run at binding time.

| Field | Contract |
| --- | --- |
| schemaVersion, studioApi | Integer 3 and an exact supported version tuple. |
| id, version | Reverse domain package ID, lower case, up to 96 characters. Three decimal components up to 32 characters total. Use a fresh version directory for each changed package. |
| panels | 1–16 distinct IDs per package. The saved key is package ID, slash, panel ID. Preserve it across compatible versions. |
| id, title, entry | Lower-case slug up to 64, human-readable name up to 100 and single local ESM filename. Bundle dependencies. |
| configVersion | Positive integer up to 65535. Keep older configuration readers deterministic. |
| blockTypes | Up to 32 exact reflected IDs. Required with self bindings. Omit for a general panel. |
| bindings | Up to 32 identifiers. All required unless marked optional. An incompatible required binding prevents mount. A missing optional handle is absent. |
| parameter | Exact reflected name through self, or a saved node ID and field. Optional type asserts the catalog type verbatim. Declare access read or write. The host intersects declared access, mutability, read-only flags, reserved names and current ownership. |
| variable | Saved variable ID, access and optional primitive type. The runtime may expose an override. |
| measurement | Exact format, transport selected by the saved producer, optional self true. A self measurement resolves on the associated block only when its own contract matches. No stream declaration is needed for a settings-only editor. |
| Constraints | Optional unit, minimum, maximum and positive step. Bounds constrain input. Step guides the widget. Reflection and the block still decide what is valid. |

Select the block in Graph and choose **Open Custom Editor**. A self-contained editor opens immediately. Bind external meters explicitly if needed. **Close editor** releases its subscriptions. **Add to layout** explicitly creates a saved panel. Application panels and detached views use saved bindings. An absent package leaves a repairable saved record. Reinstall the reviewed package, or explicitly repair its targets in Layout Editor.

For a stopped local editor, writing a writable scalar changes a literal in the graph. Edits participate in the ordinary document save. Expressions stay under Properties. Runtime changes last for that execution. Check the binding's state source and readback after every mount. Stage related parameters with `await context.writePatch({ threshold: -24, ratio: 3 })` using binding keys. Each name must identify a distinct writable parameter on one submitted block. Wrong owner, aliases for one field, variables and unknown keys reject the whole request before dispatch. A graph edit uses one store update. A runtime stage uses one conditional POST. Wait for readback to determine the values in use. Individual acceptance, patch acceptance and observed values can arrive at different times. A peer can overwrite any staged value.

For continuous input keep one gesture per control and call sample during movement. Send finish once on release. On cancellation, discard pending motion. Already staged samples can still apply. Treat a replaced sample as superseded. Surface a refused finish even when its exception is named AbortError. Limit drawing to a frame callback, keep status errors visible until recovery and show stale data on disconnect. Use the abort signal to stop subscriptions and outstanding work. Cancel animation frames and remove handlers on destroy. Write discrete commands through write(). An overloaded queue rejects explicitly. Retry only on a new operator action. Never carry a handle or staged patch across executions.

## Block roles and measurement sources

Use API 1.6 for `roles`, `declaredType` or `sources`. The following panel fragment adds an RF front end and an optional I/Q monitor. Replace the example IDs and settings with exact values from your catalog. Keep the binding names stable across compatible package versions.

```json
{
  "id": "receiver", "title": "Receiver", "entry": "receiver.mjs", "configVersion": 1,
  "roles": {
    "front": {
      "title": "Front end", "blockTypes": ["example::Tuner<float32>"],
      "parameters": {"level": "gain", "tune": "center_frequency"}
    }
  },
  "bindings": {
    "level": {"kind": "parameter", "access": "write", "declaredType": "float32", "unit": "dB", "step": 0.1},
    "tune": {"kind": "parameter", "access": "write", "declaredType": "float64", "unit": "Hz"},
    "iq": {"kind": "measurement", "optional": true, "format": "scalar-status-json-v1",
      "sources": [{"blockType": "example::Probe", "settings": {"channels": "2", "labels": "I,Q", "units": "V,V", "schema": "2"}}]}
  }
}
```

A role key is local to the manifest. Each parameter maps an existing binding name to an exact reflected field. Use one role per group of settings intended for a single instance. All members must agree on optionality. Mark every member optional to make a role optional. A slot belongs to at most one role and cannot also bind itself. Studio saves only the explicit node and parameter targets. Missing, split or incompatible groups stay unresolved. Users can select the same instance for two roles deliberately. The two views will then share settings.

Each named measurement is a separate source selection. Alternatives in `sources` are ORed. Each alternative requires the exact producer type and every listed reflected setting with its exact resolved text. Include dimensions, ordered channel IDs, units and schema version when represented by the producer. The format and selected stream contract must also agree. Omit `sources` to retain format-based discovery. Validate the frame in the renderer too, particularly if metadata can change at runtime. No setting asserts facts about physical wiring.

`type` checks the normalized catalog type and `declaredType` checks the exact native declaration. Setting both requires both. The host rejects a conflicting known unit. A unit supplied only by a package is a presentation hint. No conversion takes place. Numeric descriptor bounds intersect representable native limits with the declared range. `minimumExcluded` and `maximumExcluded` mark open endpoints. Decimal strings preserve wide integers and `defaultValue` is catalog text when present. Step is for interaction. Use the live effective value for readback. Handle exceptions from every write.

## A first editor from JSON

Save this as `tone.json`. A control widget declares its presentation. The binding declares access and compatibility. Here Studio selects the instance when the editor opens.

```json
{
  "id": "org.example.tone",
  "version": "1.0.0",
  "panel": {
    "id": "editor",
    "title": "Tone source",
    "configVersion": 1,
    "blockTypes": ["gr::blocks::basic::SignalGenerator<float32>"],
    "bindings": {
      "frequency": {"kind":"parameter","access":"write","self":"tone_frequency","type":"float","minimum":20,"maximum":20000,"unit":"Hz"},
      "level": {"kind":"parameter","access":"write","self":"amplitude","type":"float"},
      "seed": {"kind":"parameter","access":"write","self":"seed"}
    },
    "groups": [
      {"title":"Tone","controls":[
        {"binding":"frequency","label":"Frequency","widget":"log","min":20,"max":20000,"step":1},
        {"binding":"level","label":"Level","widget":"slider","min":0,"max":1,"step":0.01}
      ]},
      {"title":"Noise","controls":[{"binding":"seed","label":"Seed","widget":"number"}]}
    ]
  }
}
```

Install the SDK tarball and esbuild 0.25 locally. Choose an empty staging directory. The form compiler validates the panel and emits an ordinary executable manifest and module. Review these bytes before approval. Copy the directory containing the manifest and module to distribute it. Include the license with your source and distributions.

```sh
npm install ./gnuradio-studio-sdk-1.7.0-beta.1.tgz esbuild@0.25
npx --no-install gr4-build-panel tone.json staging
npx --no-install gr4-approve-panel --check staging org.example.tone 1.0.0
npx --no-install gr4-install-panel staging/org.example.tone/1.0.0 extensions
npx --no-install gr4-approve-panel extensions org.example.tone 1.0.0
```

For Vite supply the absolute path to `extensions` as `GR4_STUDIO_EXTENSION_DIR` before startup. For packaged Electron install and approve in `<userData>/extensions` on the UI machine, including when using a remote Control Plane. Restart Studio after approval. Add the native block to a graph and select it. Choose **Open Custom Editor**, check the field matches, then open the editor. In-app and popout applications use the existing saved panel layout. Each panel has its own ID, configuration and binding map. The inspector is always available. For an application panel omit `blockTypes` and `self`. Choose **Add application panel** in Layout Editor. Use **Edit panel bindings** to repair or change any saved targets.

Form widgets are number, slider, log, knob, toggle, select, meter and status. Use groups of labeled controls and optional unit, choices, step and bounds. Set explicit min and max for ranged widgets. The log minimum is positive. A numeric field understands SI suffixes such as 4.7k. Use decimal strings with no SI suffix for 64-bit integers. Exact integer text is preserved independently of the browser's numeric range input. Select controls can use reflected choices. Range controls support arrows and Home/End. Knobs add vertical drag, Shift for fine motion and the same keyboard range. The initial theme and subsequent updates supply colors. Use built-in plot associations for standard plots next to the editor. The form builder supplies a fixed responsive grid.

## Composed and custom modules

A package directory is `ROOT/<id>/<version>/`. It contains `manifest.json` and up to 16 single-file browser ESM entries. For example, save this manifest and bundle the following source into `instrument.mjs`.

```json
{
  "schemaVersion":3,
  "studioApi":{"major":1,"minMinor":4},
  "id":"org.example.instrument",
  "version":"1.0.0",
  "panels":[{
    "id":"monitor","title":"Signal monitor","entry":"instrument.mjs","configVersion":1,
    "bindings":{
      "gain":{"kind":"parameter","type":"float","access":"write","unit":"dB","minimum":-30,"maximum":20},
      "clock":{"kind":"variable","access":"write","type":"number","optional":true},
      "spectrum":{"kind":"measurement","format":"dataset-xy-json-v1","optional":true}
    }
  }]
}
```

```js
import { control } from '@gnuradio/studio-sdk/controls'
import { decodeSpectrum } from '@gnuradio/studio-sdk/data'

export function mount(root, ctx, initial) {
  const gain = ctx.bindings.gain
  const release = control(root, gain, {
    binding: 'gain', label: 'Gain', widget: 'knob', min: -30, max: 20, step: 0.1
  })
  const status = document.createElement('output')
  root.append(status)
  const unsubscribe = ctx.bindings.spectrum?.subscribe(frame => {
    if (frame.kind !== 'binary') return
    const data = decodeSpectrum(frame.bytes)
    frame.reportSequence(data.seq)
    status.textContent = data.bins + ' bins'
  })
  function update(state) { root.style.color = state.theme.text }
  update(initial)
  return { update, destroy() { release(); unsubscribe?.() } }
}
```

Bundle with `npx --no-install esbuild instrument.js --bundle --format=esm --platform=browser --outfile=staging/org.example.instrument/1.0.0/instrument.mjs`. Preserve notices for bundled libraries. For pure validation import `extensionManifest` from `@gnuradio/studio-sdk/validation` and call `safeParse`. The runtime and packed tools use this same schema. API 1.7 uses the exported TypeScript `ExtensionManifest` and bundled parser. The historical visualization JSON schema covers schemas 1 and 2.

### Bindings and identity

* A parameter matches a reflected field by exact name, optional reflected type and access. An editor declares exact, fully qualified `blockTypes` and a field's `self` name. Studio restricts writable targets by reflection, required access and the submitted node's execution identity. Identity and stream transport internals are reserved. A required incompatible target prevents mounting. Inspect an optional target for undefined.
* A variable resolves by graph ID. Its effective value is the owner's resolved graph value. A write updates a live override through ordinary variable propagation while running. It edits the graph outside the run. Detached updates require an active owner. Graph values do not establish that each downstream block applied its patch.
* A measurement uses the saved transport, format and wire, validated again against the current stream. Each subscription receives complete named frames through the snapshot hub. No inter-stream time alignment is implied. Frames can be shared with built-in plots. Ordered audio has its own host. An absent live source delivers no frames.
* The loader resolves the package from the enabled index only. Graphs store package-qualified IDs and named target records under `bindings`. Channel names never refer to endpoints or run IDs. Saved JSON preferences are independent, versioned, validated and migrated. To upgrade, review the new version, approve it, reload and supply a synchronous `migrateConfig` when changing the config version. A missing module or unsupported migration leaves the saved record available.

### Lifetime and controls

The entry exports synchronous `mount(root, context, initial)` returning `{ update(state), destroy() }`. Render inside the supplied root with HTML, CSS, SVG, Canvas or WebGL. A new execution or changed binding can replace the instance. The host calls update for size, scale, theme, visibility and configuration. Stop animation while hidden. Release resources on destroy, including textures, workers and global listeners. Use `context.signal` for lifetime and `frame.signal` for work on an individual frame. The SDK owns no React root, scheduler, runtime credentials or application query cache.

Use `binding.observe(listener)` to receive current state and subscribe. Keep its disposer. `state()` returns a snapshot. `refresh()` requests a read. Field state distinguishes requested, staged acceptance and effective readback, with pending, stale, unconfirmed and error indicators. An accepted write can remain unconfirmed if the block never applies it, normalizes it, or another writer wins. Use effective values for calibrated output. Server rejects surface as rejected promises. A gesture can supersede intermediate samples. Always send the release value with `finish`. Use separate ordered `write` calls for commands.

```js
const turn = gain.gesture()
await turn.sample(0.5)
await turn.finish(1.5)
const off = gain.observe(({ effective, unconfirmed }) => {
  dial.draw(effective, unconfirmed)
})
context.signal.addEventListener('abort', off, { once: true })
```

The control layer has no dependency on the optional UI library. Use `form(spec)` or `control(container, handle, spec)` from the controls subpath, or consume the same state from a custom renderer. Use `/data`, `/plotting` and `/waterfall` as described in the visualization guide. Use `context.saveConfig(values)` for preferences and `context.report('warning' | 'error', message)` for concise diagnostics. Detached configuration has session lifetime.

### Offline qualification

```js
import { mountExtension, mockControl } from '@gnuradio/studio-sdk/mock-bindings'
import * as editor from './instrument.js'

const gain = mockControl(1)
const host = mountExtension(editor, document.body, { gain: gain.handle })
gain.delay(50)
await gain.handle.write(2)
gain.apply()
gain.refuseNext('Outside native limits')
await gain.handle.write(300).catch(console.info)
gain.disconnect()
gain.reconnect(1)
host.destroy()
```

The mock models explicit acceptance and application. Use the snapshot mock's frame delivery helpers or a measurement fixture for synthetic tests. Verify native reflection, DSP behavior, settings readback, migration, reconnects and the terminal gesture against installed Studio before distributing.

**Approval runs trusted code in the Studio renderer.** It pins the manifest and every reviewed entry by hash. The module has page privileges. Approval is not a sandbox, identity verification or a permission boundary against a malicious executable. Distribute immutable self-contained entries, review dependencies and avoid dynamic code loading. A saved graph alone never installs, approves or enables an extension.

## Ordered writes and readback

A successful runtime write acknowledges staging on one block in the selected execution. The scheduler can still defer or normalize a setting. The handle shows requested intent, the accepted stage and the effective value from a separate read. Presentation precision and physical units belong to the author. Equality against readback can stay unconfirmed after float32 conversion, native clamping, representation changes or another client's edit. Use a tolerance appropriate to the reflected field for a numeric indication. For exact 64-bit integers compare the canonical decimal strings. Never infer which client caused a matching observation.

A discrete command consumes one ordered slot. A block admits one active command plus eleven ordinary waiting commands. Two extra waiting slots are available to gesture finishes. The optional saturated flag signals that ordinary capacity is occupied. Await each discrete action or handle its rejection. Capacity refusal rejects with QuotaExceededError. A failed finish ends that gesture. Keep its error visible, refresh the field and offer a new deliberate action. A disconnected or obsolete handle cannot be reused for another execution. A refused or interrupted write can be ambiguous after network delivery. Read before deciding whether to retry.

Use a grouped patch when the fields together describe one operation. Each member must be a distinct mutable setting on the same node. Acceptance covers staging of that patch. It gives neither a DSP application timestamp nor a cross-client lock. Readonly, graph, variable and measurement handles have their own lifetimes. Self-contained controls use /controls and the package types. Scientific chart authors can install uPlot for /plotting. The npm package name is independent of saved module IDs, graph bindings and manufacturer approval.

### Content size and Design previews (API 1.7)

An optional panel-level `sizing` record requires minMinor 7. Here is a wide, vertically expandable display.

```json
"sizing": {
  "minWidth": 280, "minHeight": 160,
  "preferredWidth": 760, "preferredHeight": 380,
  "expandX": true, "expandY": true, "aspectRatio": 2
}
```

Use CSS pixels for content alone. Dimensions are integers from 1 through 8192. Preferred dimensions must cover minima. Expansion defaults to false when a record is present. The optional width/height ratio (0.01 through 100) guides initial allocation. Supply compact dimensions for a readout and omit expansion. The host can shrink or enlarge any tile. Use container queries or the existing size update to reflow. Avoid resize-triggered config saves, writes and subscriptions. Without hints Studio uses the legacy fallback.

In local Design, observe control state. Graph source means authored literals or resolved expressions. A graph write edits a literal only if the descriptor permits it. A runtime write targets the current verified execution. Check stale and pending separately, and never display a requested value as effective. An unavailable measurement is not zero. Keep calculation and acquisition separate. Do not stage settings on mount, resize or update.
