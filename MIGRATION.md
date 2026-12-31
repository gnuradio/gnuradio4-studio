# Migration from PR #107

Existing graph v2 documents and the visualization SDK's schema 1 and 2 contracts continue to load. Earlier v1 graphs still use the pre-existing graph migration command. Export or save a review copy before changing a dashboard.

| Existing item | Transition |
|---|---|
| Built-in scientific view | Keep its saved association, producer declaration and plot settings. |
| Schema 1 declarative spectrum | Keep the manifest, installation and association. |
| Schema 2 executable visualization | Keep the one-producer manifest and parent settings allowlist or explicitly convert to schema 3. Legacy stages now pass through serialized conditional settings. |
| Schema 3 editor or application | Select compatible targets in Studio and save. The saved panel retains the names independently of module preference JSON. |

To convert a visualization package, declare a schema 3 panel and a named measurement with its actual payload contract. Use `context.bindings[name].subscribe` instead of the producer-local subscribe method. Declare each control field by name and assign it through the target picker or `self`. Move settings calls to the named control handles. Read field state through observable readback. Only a continuous gesture uses the coalescible path. The default data, plotting and waterfall imports are unchanged.

Replace the old panel entry through Layout Editor and bind the new panel. Studio does not infer a schema 3 target from a single producer because the choice may now span several targets. Transfer app-specific preferences using your config version/migration, with a documented new package version and fresh approval. Save schema 3 only for Studio deployments that support it. Older hosts may show these panels unavailable.

The conditional settings mode is now used for live writes from Studio. Update Control Plane and rebuild an embedded runtime before upgrading Studio deployments that edit settings. Older servers reject this mode. Read-only viewing and stored graph editing use the existing routes. No backend migration or Core changes are required. Retain your old package and document together for rollback.
