# Public Studio SDK

The local release candidate is `@gnuradio/studio-sdk@1.5.0-beta.2`. Use Studio API 1.5 with schema 3 and a matching conditional-settings Control Plane. Keep schema 1 and 2 packages for their existing visualization contracts. The [packaged developer reference](sdk/EXTENSIONS.md) has copyable executable and declarative starters, manifest fields, scope rules and deployment commands.

| Capability | Public entry |
|---|---|
| Mount, lifecycle signal, visibility, logical size, pixel ratio and theme | `ExtensionModule`, `ExtensionContext`, `PanelState` and `MountedPanel` type exports |
| Named snapshots | `MeasurementBinding.subscribe`, `Frame`, shared data readers in `/data` |
| Scientific renderers | `/plotting`, `/waterfall`, `/data` |
| Parameter and graph variable controls | `ControlBinding`, `ControlDescriptor`, `ControlState`, `observe`, `refresh`, `write`, `gesture` |
| Configuration and diagnostics | `saveConfig`, `migrateConfig`, `report` |
| Optional UI | `/controls` with `control` and `form` |
| Manifest validation | `/validation` and `ExtensionManifest` |
| Standalone programmatic test | `/mock-bindings`; previous snapshot test helpers in `/mock-host` |
| Build, install and approval | `gr4-build-panel`, `gr4-install-panel`, `gr4-approve-panel` |

The root is a type import. Modules bundle JavaScript dependencies into a single ESM entry and use native browser APIs. Keep transport selection and decoding explicit. A measurement's payload and wire must match a managed snapshot producer. Each callback receives its own abort signal for processing. Do not hold borrowed decoder views across replacements without copying the needed data. Control bindings send qualified JSON values and publish readback through the host. Pin package and host versions before distributing a graph.

The optional UI includes an SI numeric field, linear/log sliders, rotary dial, toggle, enumerated selector, meter and status. It provides semantic native inputs, keyboard interaction, pointer drag, theme and pending/error feedback. Use binding methods directly for a custom knob or plot interaction. The initial declarative compiler supports field groups, unit/range/step/choice display, standard widgets and basic layout. Combine a generated panel with existing built-in plot panes in the graph. A custom frontend is needed for custom graphics, layout or transformations.

Only reviewed, approved manifest and module digests can be loaded through the built-in desktop/Vite asset route. Approved executable modules run with renderer privileges. Approval does not provide sandboxing. Do not copy an enabled index from an untrusted distribution.
