# Custom block editors

A schema 3 panel with `blockTypes` offers an **Open Custom Editor** action when a compatible active graph block is selected. List fully qualified reflected type IDs. Multiple packages may offer editors for the same type. Studio shows the exact package ID in the chooser. The normal inspector remains accessible.

Each open creates an editor pane with a distinct panel ID. The selected instance becomes the owner. Map controls to its exact reflected fields using `self`. To show a spectrum or meter from another block, declare a named measurement and choose a compatible target. An editor may also bind explicit parameters and variables elsewhere in the graph. An editor with zero external targets can open as soon as its self fields resolve.

Use the **Layout Editor** to position, resize, duplicate and rebind panes. **In-app** shows the docked layout. Use Studio's existing detached application mode to open the saved layout in a popout. A detached view has independent presentation and a readback/command connection to its session and, for variables, the owning editor. Save from the main graph for persistent settings. Stop or restart invalidates the current run. Restoring a saved graph reconstructs the panes and resolves targets against the installed packages and available reflection. Deleting a block removes its owner-bound editor and disconnects explicit references from remaining panels.

A complete custom editor exports a module with a synchronous mount and a destroy hook. Its DOM, event handlers, animation, plotting and configuration are developer-owned. The host supplies size, device pixel ratio, visibility, theme, execution state and field/measurement bindings. The optional controls library uses the same handles and can be mixed with custom HTML, SVG, Canvas and WebGL. The native block runs headless with or without the editor installed. This is a browser-side editor for reflected GR4 blocks.

See the [developer guide](DEVELOPER_GUIDE.md) and [SDK reference](PUBLIC_SDK.md).
