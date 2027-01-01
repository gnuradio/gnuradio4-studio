# AGENTS.md

## Purpose

This file defines how coding agents (e.g., Codex, ChatGPT, Claude Code) should operate within the `gr4-studio` repository.

The goal is to ensure consistent, incremental, and architecture-aligned changes while integrating Studio-compatible GR4 blocks and the new control/data plane model.

---

## Core Principles

### 1. Minimal, Incremental Changes

* Always prefer small, reviewable changes
* Avoid large rewrites unless explicitly requested
* Keep commits scoped to a single concern

### 2. No Legacy Control Plane Assumptions

* Do NOT assume old GNU Radio control plane APIs exist
* Only use the minimal control plane (sessions + blocks)
* Do not invent backend endpoints

### 3. Data Plane is Block-Owned

* Blocks expose their own data interfaces (ZMQ, HTTP, WebSocket, etc.)
* The control plane is NOT responsible for data streaming
* UI binds directly to block-defined interfaces

### 4. Exact Block ID Matching

* Studio compatibility is based on exact fully qualified reflected block IDs
* Do NOT use fuzzy matching or heuristics
* Do NOT assume metadata capability exists

### 5. Separation of Concerns

* Exposure/binding ≠ rendering
* Graph model ≠ execution model
* Frontend ≠ GR4 runtime blocks

### 6. Prefer Explicit Over Implicit

* Transport must be explicitly configured (e.g., `transport` param)
* Do not infer behavior from strings (e.g., endpoint prefixes)

---

## Studio-Compatible Blocks

The repo includes first-party blocks under `blocks/`.

Initial block families:

* `StudioSeriesSink`
* `Studio2DSeriesSink`
* `StudioDataSetSink`
* `StudioImageSink`

These are:

* Real GR4 blocks
* Installed into the GR4 prefix
* Reflected via `/blocks`

They are NOT frontend-only abstractions.

---

## Producer, visualization and panel contracts

* Declare exact block IDs, allowed transports, descriptor formats, wire encodings and parameter mappings in `src/features/graph-editor/runtime/producer-contracts.ts`.
* Save the producer contract on the graph node when a built-in node is created or an external producer contract is accepted. Runtime submission must work with zero panels and without a visualization association. Keep stream identity separate from panel identity.
* Discover declarative bindings only from the enabled frontend index. Keep paths derived from validated package identities and versions. Reject executable fields from schema 1. Require operator-approved manifest and entry hashes for schema 2. Reuse the common registry and panel host. Exact native reflection validates all semantic mappings. See `docs/declarative-visualization-extensions.md`.
* Persist qualified binding and visualization IDs on panels. Keep each saved producer declaration independent of packages. Never discover or enable packages from a graph or Control Plane response.
* Register built-in views in `src/features/workspace/model/visualization-registry.ts`. One block type can have several associations. Choose decoders by transport and wire contract. Spectrum uses JSON over HTTP and binary over WebSocket with the same descriptor format.
* Use `src/features/application/panel-plan.ts` and `panel-host.tsx` for display selection, availability and React lifetime. Subscribe snapshot adapters through `src/features/application/runtime/snapshot-hub.ts`. Never open a poller or socket per snapshot panel. Release on hide, pause, failure, unmount and binding changes. Keep ordered audio on its dedicated playback path.
* Resolve managed streams from current descriptors with `runtime-binding-resolution.ts` and `stream-identity.ts`. Include server, session and execution identity even when URLs repeat. Observe sessions centrally. Coordinate window handoff with `OwnedDisplay` before mounting transports.
* Keep extension cleanup deterministic. Abort scoped settings and frame deliveries before destroying a custom mount. Keep renderer failure local to its panel.
* Keep decoders outside the hub. Check cancellation after asynchronous work. Retain at most one pending snapshot per consumer and keep frame data out of editor stores and query caches.
* Use `scoped-settings.ts` for submitted, writable runtime targets. Stage once, read back separately and discard obsolete results. Never replay writes on reconnect. Run `scripts/visualization-browser-acceptance.mjs` with and without `--http` against an isolated Vite and native runtime pair when changing delivery or ownership.
* Read and write only graph document version 2. Persist explicit visualization IDs and preserve saved panel IDs, hidden panels and unavailable view configuration. Create default panels during node insertion. Treat an empty panel list as intentional and key layout by panel ID.
* Check document round trips, native YAML equivalence, descriptor validation and both display paths when changing these boundaries. Keep the registry internal. Expose custom mounts through sdk/index.d.ts, never through internal stores or raw runtime routes.

---

## Transport Modes

Use the explicit `transport` parameter. Supported modes depend on the producer and include `http_snapshot`, `http_poll` and `websocket`. `zmq_sub` is reserved.

Validate against the saved contract. Match current-session streams by exact `block_instance_name` and use the advertised path when available. Keep runtime allocation and binding outside the renderer.

---

## HTTP Behavior Reference

When implementing HTTP-based sinks:

* Model behavior after:

  * `gr4-incubator HttpTimeSeriesSink`

This applies to:

* polling semantics
* snapshot semantics
* endpoint structure

---

## Frontend Rules

* Do NOT simulate backend state
* Use polling for session updates
* Keep execution logic simple and deterministic
* Avoid async race conditions

Binding layer responsibilities:

* resolve connection info from node params
* validate configuration
* expose normalized binding object

Rendering is handled separately.

---

## Blocks Subproject Rules

* Must build as real GR4 components
* Must be installable into prefix
* Must not depend on frontend runtime
* Keep transport logic encapsulated per block

---

## What NOT to Do

* Do NOT add SSE or streaming to control plane
* Do NOT invent graph persistence APIs
* Do NOT embed block definitions in frontend only
* Do NOT overgeneralize transport abstraction early
* Do NOT couple UI rendering to block identity

---

## Implementation Workflow

Use the current contract docs for implementation context:

* `docs/studio-blocks-architecture.md`
* `docs/studio-blocks-payload-contracts.md`

Execution rules:

1. One step at a time
2. Review changes after each step
3. Do not skip steps
4. Do not expand scope beyond the current step

---

## When in Doubt

Prefer:

* simpler over more abstract
* explicit over implicit
* concrete over generic
* working over perfect

And always align with:

> "The correct direction is simpler, not more abstract."

## Local Artifacts

* Store implementation plans, working notes, and audits under `.doc/`.
* Store generated screenshots, validation reports, and other evidence under `.evidence/`.
* Keep both directories ignored. Never stage or commit their contents.
