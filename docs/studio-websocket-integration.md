# Studio WebSocket Integration

This guide is for Studio contributors implementing first-party WebSocket
support. Independent visualization developers register their packages through
the enabled index outside Studio source. See the [custom widget guide](custom-visualization-extensions.md)
or [declarative producer guide](declarative-visualization-extensions.md).

Studio's managed WebSocket sink families include

- `StudioSeriesSink`
- `Studio2DSeriesSink`
- `StudioPowerSpectrumSink`
- `StudioWaterfallSink`
- `StudioAudioSink`
- `StudioScalarSink`
- `StudioStatusSink`

## Core rules

- The block owns the data plane.
- Transport must be explicit via the sink's `transport` parameter.
- Studio must not infer websocket support from the endpoint string.
- The control plane stays session/block focused and does not own streaming.
- Binding is keyed by exact reflected block ID.

## Native block checklist

1. Add `websocket` as an explicit supported transport for the sink family.
2. Keep the listen address in the block's `endpoint` parameter.
3. Parse the endpoint into host, port, and path inside the block.
4. Start the websocket listener from the block lifecycle, not from the control plane.
5. Keep `http_poll` working unchanged.
6. Make `settingsChanged()` cheap enough for immediate runtime updates.
7. Only restart transport when the sink is already running and the transport or endpoint actually changed.
8. Keep transport-specific state inside the block or a sink-local helper.
9. Emit one complete frame per websocket message.
10. Prefer latest-frame-wins behavior over unbounded queueing.
11. Use `update_ms` as the live websocket cadence gate if the sink needs explicit rate limiting.

## Frame format guidance

- If the payload is naturally tabular numeric data, a binary websocket frame is usually the best fit.
- If the existing payload is already canonical JSON and the update rate is moderate, a JSON websocket frame is acceptable.
- Keep the frame contract sink-specific; do not generalize all websocket sinks into a single shared payload format.
- If the sink exposes `update_ms`, wire it into the websocket send path in the same way as the existing Studio series and 2D series sinks.

## Frontend checklist

1. Declare the exact reflected IDs and transport, payload and wire contracts in `src/features/graph-editor/runtime/producer-contracts.ts`.
2. Register each view and decoder in `src/features/workspace/model/visualization-registry.ts`.
3. Resolve the exact session stream and mount through `PanelHost` in an `OwnedDisplay`. Use `snapshots.subscribe` in `src/features/application/runtime/snapshot-hub.ts` for snapshots. Only ordered audio retains the single-panel guard in `panel-plan.ts`.
4. Keep the parser responsible for validation and normalization. Consume `frame.data` for binary or text and `frame.json()` for immutable JSON. Report sequence numbers where available. Check `frame.signal` after every asynchronous step.
5. Keep the renderer focused on normalized plot frames.
6. Add focused tests for binding resolution, transport selection, and payload parsing.

## Validation checklist

- Native bind starts and remains reachable on the configured port.
- Browser or CLI websocket client can complete the handshake.
- A first frame arrives without a runtime error.
- Two snapshot panels share one socket. Pausing one leaves the other live. The final release closes the socket and cancels retries.
- Revalidate the execution on reconnect. Check detached handoff and restart with the same route. See [Studio block architecture](studio-blocks-architecture.md#shared-visualization-runtime).
- Live transport changes do not stall startup.
- `http_poll` remains functional if the sink supports it.

Use those blocks and their [payload contracts](studio-blocks-payload-contracts.md)
as references when adding WebSocket support to another family. Preserve
first-frame delivery at startup where the sink supports it.
