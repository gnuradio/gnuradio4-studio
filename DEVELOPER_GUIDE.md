# Building an independent Studio application

Use [the packaged walkthrough](sdk/EXTENSIONS.md) to start an editor from a single JSON file or compose your own module. Use [block editors](BLOCK_EDITORS.md) for instance selection and display modes. The engineer who builds the native block and the panel author can work independently. The SDK includes type declarations, compiled validation, display readers, plots, controls and a deterministic mock runtime.

## Choose a package shape

| Goal | Build and entry |
|---|---|
| Set up ordinary parameter controls without writing frontend code | Define groups, declared slots, reflected self fields and standard controls in JSON. Invoke the panel form builder. |
| Combine controls with scientific plots | Bundle a schema 3 module. Use `control` to compose fields, then use `/data` and Canvas or the plotting package for one or more named measurements. |
| Implement custom interactions | Use gesture samples and a final write from a custom element. Use a frame's cancellation signal and report sequence when known. |
| Configure existing plots without an executable entry | Start with the [declarative visualization guide](docs/declarative-visualization-extensions.md). |

## Package workflow

Use independent package IDs and publish a new version for incompatible changes. Keep the panel local ID stable across compatible upgrades. Start with one panel and a single entry. Optional bindings should leave a useful reduced display. Give a binding the narrowest required access. Exact choices include catalog type spelling and the stream's payload format. Review writable choices in Studio before saving a graph. The package checks verify structure and local entry bytes. Only the running catalog and native execution can verify the actual block and scheduler behavior.

Connect a parameter-only panel through a graph containing the target. Create a measurement only when the panel needs one. For multiple measurements, connect the respective native sinks, author their saved producer contracts in Layout Editor, then bind each slot. Each source has its own cadence. For repeated views of one measurement, select the same graph node. This reuses the shared snapshot connection in that renderer.

Use the SDK mock to drive delay, refusal and replacement before involving DSP. Exercise initial, accepted and observed states, hidden and restored panels and mandatory disposal. In Studio, test right after starting, after pausing display, after stopping and after replacing a run. Confirm graph propagation through a parameter's effective value. Exercise a second editor, duplicate and restore, remove an optional provider and restore it with an upgraded configuration. Check the inspector and a second browser tab for convergence after a commit. Make sure a final gesture value survives request latency. Graph configuration and panel configuration have separate versioning.

## Deployment choices

The package folder and saved graph travel together. Install any required native plugins into a normal GR4 plugin search directory on the runtime machine. On the UI host, install each reviewed package under your own extension root with the supplied installation tool and enable the exact reviewed bytes. The extension root contains one deployment-owned index. Keep it outside imported graphs. For Vite set `GR4_STUDIO_EXTENSION_DIR` to the enabled extension root at startup. Packaged Electron serves the `extensions` subdirectory of its user data directory in both local and remote backend modes. The Vite variable does not override this directory. For a static web deployment place the reviewed files under `studio-extensions/` beside the frontend entry page and disallow SPA fallback in that namespace.

Patched Studio beta editing requires the conditional staging protocol. A schema 3 panel also requires a host that understands the saved named targets. Install matching components together. A new graph can open with the extension disabled. Restore a reviewed compatible package, reload the application and edit any unresolved saved bindings. The application keeps module URLs, credentials and execution identities out of graph documents.
