# Studio Blocks Architecture

The first-party blocks in `blocks/studio` own their data planes. The Control Plane
manages sessions and allocates stream routes. Studio owns binding, panel lifetime
and rendering policy. For package authoring, see the
[custom visualization guide](custom-visualization-extensions.md) and
[declarative visualization guide](declarative-visualization-extensions.md).

## Producer, binding, visualization and panel

The producer is the graph node that publishes a stream. Its saved declaration
lists the transport, descriptor format and wire encoding the graph can use.
A binding associates an exact, fully qualified reflected block ID and compatible
contracts with a visualization. The visualization supplies the renderer and
decoding policy. Studio resolves bindings by exact ID.

A panel is an instance of a view. It references the producer by `nodeId` and
selects the view by `visualizationId`. External panels also save the qualified
`bindingId` from the frontend catalog. The panel's own `id` anchors the layout
and survives a node rename. Panels can share a producer and visualization while
owning separate visibility, titles, preview flags, plot styles and widget
preferences. Producer settings such as FFT size stay on the node.

| Boundary | Responsibility |
| --- | --- |
| `graph-editor/runtime/producer-contracts.ts` | Exact native type IDs, authoring defaults and transport contracts. `known-block-bindings.ts` projects them for existing parameter adapters. |
| `graph-editor/model/nodeFactory.ts` and `graph-editor/store/editorStore.ts` | Snapshot producer defaults when adding a block and allocate a fresh panel ID for each default view on insertion or paste. |
| `graph-document/model/schema.ts` | Validate version 2 graph structure, panel identities and saved layout references. |
| `runtime-submission/model/toGrctrlPayload.ts` | Export each active producer once after execution-mode and routing transformations. Use the saved contract for the chosen transport. |
| `workspace/model/visualization-registry.ts` and `extension-catalog.ts` in the same directory | Register built-in views and validate enabled schema 1 and approved schema 2 bindings. The first built-in view is the authoring default. |
| `application/application-view.tsx`, `panel-plan.ts` and `panel-host.tsx` | Walk visible layout leaves, check compatibility, select the renderer and mount it with a panel and binding identity. |

Paths in the table are relative to `src/features/`. A typical version 2
spectrum producer has this `graph.nodes[].stream` value.

```json
{
  "contracts": [
    { "transport": "http_poll", "payloadFormat": "dataset-xy-json-v1", "wire": "json" },
    { "transport": "websocket", "payloadFormat": "dataset-xy-json-v1", "wire": "binary" }
  ]
}
```

The existing node `parameters.transport` selects the row. The Control Plane
receives the flat `transport` and `payload_format` values. The selected
contract and any explicit `payload_format` parameter must agree.
`stream_id` defaults to the node instance name. Paste clones the contracts and gives an explicit producer
stream ID a new name. Virtual routes keep their own `stream_id` semantics.

An example record in `metadata.studio.panels` follows.

```json
{
  "id": "left-spectrum", "nodeId": "fft", "kind": "series2d",
  "visualizationId": "builtin.spectrum", "visible": true, "previewOnCanvas": false,
  "plotStyle": { "palette": { "kind": "custom", "colors": ["#22d3ee"] } }
}
```

## Graph persistence

Studio reads and writes `gr4-studio.graph` version 2 in `.gr4s` files.
Each saved data panel identifies its visualization and producer explicitly.
An absent workspace loads with empty panel and variable lists. Studio saves
both lists explicitly. A saved layout references stable panel IDs. Control
widget IDs are unique within the document and stay with their widgets when
bindings are renamed or widgets move between panels. When a graph has panels
but no saved layout, Studio arranges the existing views in a default layout.

Producer declarations are saved independently of panels and extension packages. Packages are loaded from the deployment's enabled
index. A missing package yields an unavailable panel and preserves its saved
IDs, configuration and producer declaration. A missing native plugin can
prevent the graph from executing because the runtime needs the producer's
block type. Unknown view IDs and opaque `config` and `configVersion` values
survive save and reopen. Malformed plot styles are retained in
`invalidPlotStyle` until they are replaced.

The graph document version governs the saved `.gr4s` file. The manifest schema
version governs the package JSON structure. The Studio visualization API
version governs the host interface. A widget's `configVersion` governs that
widget's saved preferences and migrations.

## Transport and stream resolution

The graph selects an explicit `transport` parameter from the producer's saved
contracts. Layout Editor can save a proposed contract when adding the first
view or extend the declaration with a selected transport. Saved contracts
drive native export even with zero panels. See the
[published payload contracts](studio-blocks-payload-contracts.md#published-snapshot-contracts)
for the family-specific transport and wire combinations.
`producer-contracts.ts` defines exact types and parameter mappings.
`zmq_sub` is reserved.

`runtime-session/model/runtime-binding-resolution.ts` resolves the current
session's advertised route from `session.streams[]`. It checks readiness,
exact block instance name, unique descriptor and stream ID, selected
transport, saved format and session route. A present but unusable descriptor
list yields a binding error. Some built-in views can fall back to an authored
endpoint when the descriptor list is absent. Executable widgets require a
compatible managed session stream. The resolver uses the advertised endpoint
for managed bindings. Legacy endpoint values can remain in saved graphs.

The native block selects the publication cadence. `update_ms` controls
snapshot WebSocket cadence where the producer exposes it. The browser
poller waits at least 100 ms between HTTP requests. For first-party sink
changes, follow the [WebSocket integration checklist](studio-websocket-integration.md).

## Shared visualization runtime

`runtime-session/store/runtimeSessionStore.ts` polls linked sessions in one
editor loop. `runtime-session/model/stream-identity.ts` combines server
instance, session ID and creation time into a session key and adds the
execution ID for each run. Older backends distinguish runs by observable
transitions.

The common panel host mounts views with compatible contracts, and isolates
renderer errors to the affected panel. Custom modules own their DOM and
domain decoding. The host remounts when panel, renderer, execution or stream
binding changes. Visibility and size determine whether snapshot consumers
subscribe. Pausing retains the panel's last frame. Stop, loss of binding and
execution replacement tear down the live subtree. Frames stay out of graph
documents and query caches.

`application/runtime/snapshot-hub.ts` owns one WebSocket, sequential HTTP
poller or one-shot fetch per active execution, stream, route and contract.
Each consumer can have one active callback and one replaceable pending frame.
The final release aborts delivery and closes the source. Binary buffers are
private copies. Text and lazily parsed, frozen JSON are shared. Consumers
check cancellation after awaiting work. Ordered audio retains its own queue
and a single eligible playback panel per producer.

`runtime-session/model/scoped-settings.ts` validates submitted targets and
reflected writable fields through a caller-supplied identity check and a
fresh session check. A staged response records acceptance. Read the block
again for applied values. The server can change runs between a check and
a write. Studio scopes operations to the current execution and leaves
graph defaults intact. Use the established editor synchronization paths
to apply runtime values to the graph.

## Display defaults

WebSocket-capable sinks default to `websocket`. DataSet and Image use HTTP.
Display sinks with `update_ms` or `poll_ms` default to 50 ms on the producer.
Audio has separate packet and playback buffer settings. Spectrum and
waterfall default to 48 kHz. Set the sample rate to the actual input rate.
Waterfall history defaults to 5 seconds, rounded up to complete FFT frames.

Manual ranges default to −1…1 for scalar series and generic DataSets, −2…2
for XY, and −140…10 for spectrum power and waterfall intensity in dB. Image
bounds default to the 256 × 256 frame dimensions. The properties dialog
validates literal settings and shows FFT bin spacing, averaging duration and
effective waterfall history where applicable. Series plots use sample indices
on the horizontal axis. Unused `topic` and legacy waterfall X/Y bounds remain
loadable and are hidden and omitted from runtime export.

## Virtual Graph Routing

Studio supports editor-only virtual routing blocks modeled after GNU Radio Companion virtual source/sink usage:

- `studio::VirtualSink`
- `studio::VirtualSource`

These blocks are graph-document/editor constructs only. They are preserved in `.gr4s` documents, but they are removed before runtime `.gr4c` submission. Runtime export connects the real upstream edge of a matching `VirtualSink(stream_id=...)` directly to the real downstream edges of matching `VirtualSource(stream_id=...)` blocks.

Rules:

- `stream_id` must be a literal, non-empty route name.
- one virtual sink is allowed per `stream_id`.
- one or more virtual sources may consume a matching `stream_id`.
- a virtual source without a matching virtual sink is an error.
- a virtual sink without a matching virtual source is reported as a warning.

Studio also supports an editor-only note block:

- `studio::Note`

The note block displays its `text` parameter directly on the graph canvas. It is preserved in `.gr4s` documents and omitted from runtime `.gr4c` submission.

## Display Application Lifecycle

Desktop `--app` is a launch request independent of `metadata.application.mode`. The Electron
main process resolves one local document, overlays declared literal arguments and the initial
board on a private copy, and owns a managed backend. The renderer deserializes the graph with
the normal Studio parser, skips recovery, and binds a single in-memory tab to the existing
submission and session stores. It receives no writable file token. `StandaloneApplication`
uses `OwnedDisplay` and `ApplicationView` with the current execution key. The graph canvas and
detached display route are absent. The desktop server supplies the isolation headers up front
so service worker installation cannot reload the document during automatic startup.

An explicit Stop takes the current execution's confirmed editable literals through the
existing defaults checks. A valid restart snapshot can replace the private draft only after
that session stops. No settings request is replayed into a later execution. Closing the
window or losing the renderer retires the owned session and backend. The ordinary editor
retains ownership of its own popout sessions.

The runtime display application can render in-app or as an application-only display route. The selected mode is persisted in graph document `metadata.application`.

Supported display modes:

- `in_app`: the main Studio center view shows the display as an **In-app** tab.
- `new_tab`: Studio launches `/app-runtime/:launchId` as a separate display client.
- `popout`: Studio launches `/app-runtime/:launchId` as a popup/window. In Electron this is a native `BrowserWindow`.

The display route is a runtime client, not an editor:

- it receives a layout, panel entries, authoring inputs, submitted targets and pinned session identity
- `application/runtime/display-owner.ts` requests release over BroadcastChannel
  and waits for the session's Web Lock before mounting. In browsers without
  Web Locks, an IndexedDB version upgrade waits for the owner to close its
  connection after transport teardown. The browser closes that connection if
  the renderer crashes. A four-second timeout leaves the requesting display
  disconnected and offers **Show here** to retry.
- `display-application-page.tsx` fetches the current session before mounting and refreshes it every second. `runtime/rebind-display.ts` rebuilds stream bindings. A replacement session requires a new launch
- it does not own graph editor state
- it does not mark documents dirty
- closing it does not stop or delete the session
- parameter-bound controls write to the running session through block settings APIs
- variable-bound controls publish runtime override commands back to the owning Studio tab for the current execution only. They leave graph defaults unchanged

Repeated opens transfer the display. The previous window can request it
back with **Show here**. This coordinates same-origin windows sharing
browser storage. Independent clients can still compete for a producer.

Use the main Studio runtime controls to stop or delete sessions. Use **Open Display** to reopen a display client for an already running linked session.

See the [waterfall payload reference](studio-blocks-payload-contracts.md#waterfall-spectrum-contract)
for fixtures and manual validation.
