# Studio extension architecture

Studio hosts scientific views, custom block editors and multiblock applications through the same panel lifecycle. The graph owns native instance IDs, variable IDs, producer declarations and binding selections. The extension provides the browser entry, binding declarations, rendering and panel preferences. GR4 Core and the existing native graph stay independent of the frontend.

```mermaid
flowchart LR
  G["Saved graph<br/>nodes, variables, streams, panel bindings"]
  M["Enabled packages<br/>manifest and entry digests"]
  R["Studio binding resolver<br/>reflection and current execution"]
  H["Panel host<br/>mount, resize, theme, dispose"]
  S["Snapshot hub<br/>one upstream per active stream"]
  C["Studio control service<br/>queue and observed state"]
  P["Control Plane<br/>conditional staging and readback"]
  N["Native blocks and scheduler"]
  G --> R
  M --> R
  R --> H
  H -->|"named measurements"| S
  H -->|"named controls"| C
  C --> P
  P --> N
  N -->|"block-owned snapshots"| S
```

## Boundaries

| Layer | Responsibility |
|---|---|
| DSP and GR4 Core | Reflection, scheduler, runtime settings, transport owned by producers. The OOT DSP plugin uses installed native headers and build macros. |
| Control Plane | Running sessions and settings transport. Conditional writes reserve the session during target resolution and staging. |
| Studio | Resolves exact reflected IDs and saved targets, owns the graph variable model, lifecycle, diagnostics and approval. Built-in controls, inspector, variable propagation and OOT editors share the execution-scoped settings queue. |
| SDK | Typed bindings, subscriptions, status, prefs and theming, with independent readers, plot renderers, controls and mock host. |
| Package | Trusted module defining presentation. Plain HTML, SVG, Canvas and WebGL can share the same handles. JSON forms compile to one of these modules. |

## Binding resolution

A manifest names each slot. A slot can be required or optional. Measurements specify a payload format. Parameters specify access and can require an exact reflected type. A parameter with `self` resolves against the block for which the editor opened. A graph variable resolves by stored ID and optional scalar type. Use the manifest's unit and min/max hints where the catalog does not publish units or limits. Native validation still applies.

Studio checks measurements against the authored transport and published tuple, then resolves a managed descriptor for the current execution. Multiple named measurements can share one upstream and have independent frame cadence, sequence and lifecycle. Ordered audio remains on its dedicated playback path. The snapshot API gives no cross-source alignment guarantee.

The graph stores a package-qualified panel definition ID and a separate target map. The panel instance anchors implicit self bindings to a graph node. Explicit targets name graph node IDs or stable variable IDs. Studio remaps explicit references on rename, removes a deleted target and requires rebinding before reuse. Duplication copies prefs and bindings. An unavailable package or required target gets a diagnostic and preserves saved prefs. Deleting the owner removes its editor pane. Stop/start or replacement remounts a panel with fresh handles. A detached application uses a launch snapshot plus live session and variable readback.

## Ownership

The existing panel host selects renderers and the common module runtime owns the mounting root, resize observer, configuration migration and diagnostics. Unmount or failure aborts its signal, releases subscriptions and invokes the entry's destroy hook. Visibility pauses subscription and control refresh work. Optional reusable controls use the same public handles an extension uses for a custom renderer. Saved documents never activate a package. Executable approval verifies pinned bytes with the same trust model as the earlier visualization SDK.

## Decisions deferred

Global ordering, revisions and compare-and-set within one runtime execution need a separate protocol contract. Polling is sufficient for the qualified latest-value cases. Adding applied revisions would need a portable runtime acknowledgement that includes the actual scheduler application result. The current work adds only execution-conditional staging. Declarative forms use a fixed grouping model and built-in plot panes can be composed in the application layout. Rich formatting, arbitrary expressions and custom layouts belong in composed modules.
