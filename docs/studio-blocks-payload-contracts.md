# Studio Blocks Payload Contracts

Use these contracts when binding a widget to a Studio producer. Studio checks
the selected transport, descriptor format and saved wire encoding against the
view's contract. The receiver validates the actual frame.

## Published snapshot contracts

| Producer family | Supported transport | Descriptor payload format | Wire encoding | Payload reference |
| --- | --- | --- | --- | --- |
| `StudioSeriesSink` | `http_snapshot`, `http_poll`, `websocket` | `series-window-json-v1` | JSON | [Scalar series](#scalar-series-contract) |
| `Studio2DSeriesSink` | `http_snapshot`, `http_poll`, `websocket` | `series2d-xy-json-v1` | JSON | [Vector XY](#vector-xy-contract) |
| `StudioScalarSink`, `StudioStatusSink` | `http_poll`, `websocket` | `scalar-status-json-v1` | JSON | [Latest scalar/status](#latest-scalarstatus-contract) |
| `StudioDataSetSink` | `http_snapshot`, `http_poll` | `dataset-xy-json-v1` | JSON | [Dataset XY](#dataset-xy-contract) |
| `StudioPowerSpectrumSink` | `http_poll` | `dataset-xy-json-v1` | JSON | [Dataset XY](#dataset-xy-contract) |
| `StudioPowerSpectrumSink` | `websocket` | `dataset-xy-json-v1` | Binary | [Spectrum WebSocket](#spectrum-websocket-frame) |
| `StudioWaterfallSink` | `http_poll`, `websocket` | `waterfall-spectrum-json-v1` | JSON | [Waterfall spectrum](#waterfall-spectrum-contract) |
| `StudioImageSink` | `http_snapshot`, `http_poll` | `image-frame-json-v1` | JSON | [Image frame](#image-frame-contract) |

Ordered audio is separate. `StudioAudioSink` serves
[`audio-float32-binary-v1`](#audio-float32-binary-contract) as binary over
`websocket` through Studio's dedicated playback path. The custom snapshot
widget host excludes this contract.

## Scalar series contract

`series-window-json-v1`

Expected payload fields:

- `sample_type` required, string
- `layout` required, string
- `data` required, array of per-channel arrays
- `channels` optional, number
- `samples_per_channel` optional, number
- `tags` optional, array of generic plot tag annotations; see Optional Plot Tags below
- `max_labels` block parameter optional, maximum number of visible tag labels, defaults to `100`; marker lines/points still render when labels are capped
- `window_mode` block parameter optional, `rolling | buffered`, defaults to `rolling`
- `n_inputs` block parameter controls the number of independent input ports and plotted series

Semantics:

- `data` is channel-major series payload.
- Each `StudioSeriesSink` input port maps directly to one channel array in `data`; input samples are not interleaved.
- Real scalar payloads normalize to one plotted series per logical channel.
- Complex scalar payloads normalize to two plotted series per logical channel:
  - `<base> (real)`
  - `<base> (imag)`
- `window_mode=rolling` publishes the latest up-to-`window_size` samples.
- `window_mode=buffered` holds the previous complete window and only advances after another full `window_size` frames have arrived.
- Magnitude-only collapse is not the default normalization.

Frontend routing:

- `payloadFormat=series-window-json-v1` routes to the scalar timeseries parser, regardless of whether the sink is served over `http_snapshot`, `http_poll`, or websocket transport.

## Vector XY contract

`series2d-xy-json-v1`

Expected payload fields:

- `layout` required, must be `pairs_xy`
- `points` required, non-negative integer
- `data` required, array of numeric `[x,y]` pairs, length must equal `points`
- `sample_type` optional, string
- `render_mode` optional, `line | scatter`, defaults to `line`
- `point_size` optional, positive number
- `point_alpha` optional, number in `[0,1]`
- `tags` optional, array of generic plot tag annotations; see Optional Plot Tags below
- `max_labels` block parameter optional, maximum number of visible tag labels, defaults to `100`; marker lines/points still render when labels are capped

Semantics:

- One XY trace represented by explicit x/y pairs.
- `render_mode=scatter` enables constellation-style XY rendering without a new plot kind.
- Authored `x_label`, `y_label`, and `series_labels` metadata take precedence over payload metadata and defaults.
- When labels are not authored, `Studio2DSeriesSink` panels use generic `x` / `y` axis labels. Spectrum-like dataset, histogram, and waterfall panels retain `Frequency` / `Power` defaults.
- `autoscale=false` with `x_min`/`x_max` and `y_min`/`y_max` sets manual XY ranges for `Studio2DSeriesSink` panels.

Frontend routing:

- `payloadFormat=series2d-xy-json-v1` routes to the vector XY parser, regardless of whether the sink is served over `http_snapshot`, `http_poll`, or websocket transport.
- `Studio2DSeriesSink` is descriptor-managed when session stream descriptors are present. Browser-facing endpoints come from `session.streams[]`; authored legacy `endpoint` values are hidden from current authoring and omitted from runtime export.

## Optional Plot Tags

`series-window-json-v1`, `series2d-xy-json-v1`, and `dataset-xy-json-v1` payloads may include generic sparse annotations:

```json
{
  "tags": [
    {
      "offset": 123,
      "key": "threshold_crossing",
      "value": true,
      "label": "threshold_crossing",
      "metadata": {
        "confidence": 0.93
      }
    }
  ]
}
```

Tag fields:

- `key` required, non-empty string
- `offset` optional, finite numeric sample offset or frame-local point index
- `x` optional, finite plot x coordinate
- `y` optional, finite plot y coordinate for point annotations
- `value` optional, string, number, boolean, or null
- `label` optional, display string; defaults to `key`
- `metadata` optional, object with string, number, boolean, or null values

Rules:

- `tags` is optional; plots without tags render unchanged.
- A tag must include either `offset` or `x`.
- Studio renders tags with only an `offset` or `x` coordinate as vertical markers.
- Tags with both `x` and `y` render as point annotations on XY/scatter plots.
- The frontend bounds each payload to the first 64 tags and labels up to `max_labels` visible markers to limit clutter.
- Studio displays start and end tags as separate markers.
- `StudioSeriesSink` extracts recent GNU Radio stream tags from all input spans and emits visible-window tags from block-owned data-plane state.
- Other producers that support stream tags should use the same optional field without adding control-plane APIs.

## Latest Scalar/Status Contract

`scalar-status-json-v1`

Expected payload fields:

- `payload_format` required, must be `scalar-status-json-v1`
- `layout` required, must be `latest_scalars`
- `sample_type` optional, normally `float32`
- `presentation` optional, `scalar | status`
- `channels` required, positive integer
- `sequence` optional, monotonically increasing integer
- `has_value` required, boolean
- `labels` required, array of display labels, one per channel when available
- `units` required, array of unit labels, one per channel when available
- `values` required, numeric latest-value array

Example:

```json
{
  "payload_format": "scalar-status-json-v1",
  "sample_type": "float32",
  "layout": "latest_scalars",
  "presentation": "scalar",
  "channels": 2,
  "sequence": 42,
  "has_value": true,
  "labels": ["Quality", "Locked"],
  "units": ["", ""],
  "values": [0.91, 1]
}
```

Semantics:

- `StudioScalarSink<float32>` and `StudioStatusSink<float32>` both publish this contract.
- Input samples are interleaved by channel; each complete frame replaces the latest value for all channels.
- A non-finite channel invalidates the interleaved measurement. The producer clears `has_value` and supplies an `error` naming the first invalid channel. The numeric array retains v1 placeholders. Discard it until a complete, finite frame arrives. Older producers that silently replaced non-finite input with zero cannot be distinguished on the wire.
- `StudioScalarSink` is intended for compact latest-value metric cards.
- `StudioStatusSink` is intended for latest-value status rows.
- `has_value=false` means there is no valid current measurement. Hide every channel until the flag becomes true.

Frontend routing:

- `payloadFormat=scalar-status-json-v1` routes to the scalar/status renderer, not to a scrolling plot.
- `StudioScalarSink` and `StudioStatusSink` are descriptor-managed sinks. Browser-facing endpoints come from `session.streams[]`.
- Authored legacy `endpoint` values are ignored/omitted by current runtime export for these sinks.
- Supported transports are `http_poll` and `websocket`; `http_snapshot` is intentionally not supported.

## Dataset XY contract

`dataset-xy-json-v1`

Expected payload fields:

- `payload_format` required, must be `dataset-xy-json-v1`
- `layout` required, must be `pairs_xy`
- `points` required, non-negative integer
- `data` required, array of numeric `[x,y]` pairs, length must equal `points`
- `signal_name` optional, string
- `signal_unit` optional, string
- `axis_name` optional, string
- `axis_unit` optional, string
- `sample_rate` optional, positive number in Hz when emitted by spectrum-producing sinks
- `center_freq` optional, number in Hz added to relative FFT bin frequencies when emitted by `StudioPowerSpectrumSink`
- `tags` optional, array of generic plot tag annotations; see Optional Plot Tags above

Semantics:

- `StudioDataSetSink.window_size` defaults to `-1`, which publishes every point of the latest DataSet. A positive value publishes the last N points; zero and values below -1 are invalid. The sink retains the latest DataSet, without accumulating history.
- An invalid signal or axis selection emits an optional `error` string with an empty trace. Studio reports this as a display error. A DataSet without explicit axis values uses sample indices when `axis_index=0`.
- DataSet semantics remain sink/runtime-side.
- Payload normalizes to one XY trace for plotting.
- `StudioPowerSpectrumSink` publishes FFT frequency bins in Hz against averaged power. With `output_in_db=true` (the default), power is logarithmic in dB. With `output_in_db=false`, power is linear. The HTTP body reports `output_in_db` and `signal_unit` (`dB` or `power`).
- `StudioPowerSpectrumSink` uses `sample_rate` to space FFT bins and `center_freq` to offset those bins onto an absolute RF frequency axis. With `center_freq=0`, the x axis remains relative baseband frequency.
- `StudioPowerSpectrumSink` does not use `x_min` / `x_max`; the emitted frequency bins define the x axis. When `autoscale=false`, Studio applies `y_min` / `y_max` to the rendered power range.
- `StudioPowerSpectrumSink` with `persistence=true` uses the same contract to publish FFT frequency bins for the live phosphor spectrum renderer. Its phosphor look is controlled by `phosphor_intensity` and `phosphor_decay_ms`.

Frontend routing:

- HTTP JSON with `payloadFormat=dataset-xy-json-v1` goes through the dataset XY parser.
- Spectrum WebSocket descriptors retain `dataset-xy-json-v1` for compatibility. The actual frames are binary. The registry selects `spectrum-binary-v1` and `power-spectrum-websocket-runtime.ts` normalizes them for plotting.
- Both paths support `builtin.phosphor`. First-party bindings continue to support `persistence=true` and the original phosphor parameter names. External bindings use the typed semantic mappings in the [extension guide](declarative-visualization-extensions.md).
### Spectrum WebSocket frame

Each message contains a 44-byte little-endian header followed by exactly
`bin_count` little-endian float32 power values. The total length is
`44 + 4 × bin_count` bytes.

| Offset (bytes) | Type | Field |
| ---: | --- | --- |
| 0 | u32 | Magic `0x53505753` |
| 4 | u16 | Version `1` |
| 6 | u16 | Flags, emitted as `0` |
| 8 | u32 | Bin count, positive |
| 12 | f64 | Center frequency in Hz |
| 20 | f64 | Span in Hz, positive |
| 28 | u64 | Producer update sequence, within JavaScript's safe integer range |
| 36 | f64 | Timestamp in Unix seconds |

A single bin is at the center frequency even with a positive span. For
multiple bins, frequencies are evenly spaced from center minus half the
span to center plus half the span, inclusive. The sequence counts native
spectrum updates, so successive received messages can skip updates.

The binary header has no unit flag. Show **unknown** power units. A current
setting cannot establish which configuration produced an earlier frame.
The published
[declarative spectrum and phosphor bindings](declarative-visualization-extensions.md#producer-contract)
require dB power.

## Image frame contract

The descriptor advertises `image-frame-json-v1` for `http_snapshot` or
`http_poll` with JSON encoding. Studio recognizes the exact IDs
`gr::studio::StudioImageSink<uint8>`, `gr::studio::StudioImageSink<uint8_t>`
and `gr::studio::StudioImageSink<std::uint8_t>`. Bind to the ID reflected
by the selected runtime. Read the format identifier from the stream
descriptor. The JSON body carries the pixel data and its metadata.

| Field | Value |
| --- | --- |
| `sample_type` | `uint8` |
| `width`, `height` | Positive integers in pixels |
| `channels` | Number of interleaved channels. The documented pixel formats are 1 for grayscale, 3 for RGB and 4 for RGBA. |
| `layout` | `row_major_interleaved` |
| `has_frame` | Boolean indicating whether a complete frame has arrived |
| `data` | Flat array of integers in 0–255 with length `width × height × channels` |

Pixels run left to right within each row, with all channels of each pixel
adjacent in grayscale, RGB or RGBA order. Until the first complete frame
arrives, the sink emits a zero-filled array at the configured dimensions
with `has_frame: false`. A dimension or channel change resets that state.

```json
{
  "sample_type": "uint8",
  "width": 2,
  "height": 1,
  "channels": 3,
  "layout": "row_major_interleaved",
  "has_frame": true,
  "data": [255, 0, 0, 0, 255, 0]
}
```

The built-in image panel does not render pixels. To display images, use a
custom widget with a compatible managed stream. Check dimensions, layout,
channel counts and byte values before allocating a render buffer. The
snapshot limit applies to the JSON response, including decimal digits
and separators. See the
[widget operational limits](custom-visualization-extensions.md#operational-limits).

## Audio Float32 Binary Contract

`audio-float32-binary-v1`

Expected transport:

- WebSocket binary frames
- one complete audio packet per WebSocket message

Header layout, little-endian:

- `magic`: `uint32`, ASCII `"SAUD"` as little-endian `0x44554153`
- `version`: `uint16`, currently `1`
- `flags`: `uint16`, currently `0`
- `channels`: `uint16`, interleaved channel count
- `sample_type`: `uint16`, currently `1` for float32
- `sample_rate`: `uint32`, Hz
- `frames`: `uint32`, sample frames per channel in this packet
- `sequence`: `uint64`, monotonically increasing packet sequence
- `timestamp_ns`: `uint64`, producer timestamp in nanoseconds
- `payload`: `float32[frames * channels]`, interleaved by frame

Semantics:

- Samples are normalized float audio, normally in `[-1, 1]`.
- A non-finite channel invalidates the interleaved measurement. The producer clears `has_value` and supplies an `error` naming the first invalid channel. The numeric array retains v1 placeholders. Discard it until a complete, finite frame arrives. Older producers that silently replaced non-finite input with zero cannot be distinguished on the wire.
- `StudioAudioSink` clamps samples to `[-1, 1]` when `clip=true`.
- The frontend audio runtime should validate sequence continuity and surface gaps as underrun/stall indicators.

Frontend routing:

- `payloadFormat=audio-float32-binary-v1` routes to the audio WebSocket parser and browser playback engine.
- Playback uses a browser-owned clock; received frames are buffered for an `AudioWorklet` renderer rather than plotted.

## Waterfall spectrum contract

`waterfall-spectrum-json-v1`

Expected payload fields:

- `payload_format` required, must be `waterfall-spectrum-json-v1`
- `layout` required, must be `waterfall_matrix`
- `rows` required, non-negative integer
- `columns` required, non-negative integer
- `data` required, array of row arrays, each row length must equal `columns`
- `frequencies` optional, numeric array of bin centers, length must equal `columns` when present
- `sample_type` optional, string
- `signal_name` optional, string
- `signal_unit` optional, string
- `axis_name` optional, string
- `axis_unit` optional, string
- `fft_size` optional, positive integer
- `num_averages` optional, positive integer
- `time_span` required, positive number in seconds and quantized to `fft_size` together with `sample_rate`
- `sample_rate` required, positive number in Hz
- `history_rows` optional, derived row-count metadata preserved for compatibility
- `window` optional, string
- `output_in_db` optional, boolean
- `autoscale` optional, boolean
- `z_min` / `z_max` optional, numeric manual colormap bounds used when autoscale is disabled
- `min_value` / `max_value` optional, numeric normalization hints for the effective color range

Semantics:

- Bounded waterfall history is represented as a frequency-by-time matrix.
- `time_span` and `sample_rate` control the fixed waterfall depth on the y axis; the block quantizes the resulting duration to the configured FFT size before emitting rows.
- Rows run oldest to newest. Unfilled rows precede the history at the color-range floor. The latest spectrum stays at the bottom. Autoscale uses only real rows.
- The browser normalizes the matrix into a waterfall image frame.
- The block owns the bounded history and acts as the source of truth for the visualized window.
- The block also owns the color scale range:
  - when `autoscale` is true, it derives `min_value` / `max_value` from the live data
  - when `autoscale` is false, it uses `z_min` / `z_max` as the color range and mirrors that range back through `min_value` / `max_value`
- Waterfall authoring exposes intensity bounds only. Legacy `x_min` / `x_max` / `y_min` / `y_max` values are ignored and omitted from runtime export.
- `center_freq` offsets the emitted frequency bins in Hz; zero keeps baseband frequencies.
- The payload emits the effective quantized `time_span` and `sample_rate` used for the raster size.

New JSON producers include `valid_rows` and `range_auto` for coverage and
the effective intensity mode. Mask the first `rows - valid_rows` rows.
For older producers coverage is unknown. A floor-valued sample can be real.

### Waterfall JSON size limit

Studio accepts up to 16 MiB of UTF-8 per snapshot by default. Operators can set
`VITE_STUDIO_WATERFALL_JSON_MAX_MIB=32` before starting the Vite development
server or building Studio. Only `16` and `32` are supported. Missing or invalid
values select 16 MiB. Restart Vite or rebuild and redeploy to change the limit.

The larger budget applies only to `waterfall-spectrum-json-v1` WebSocket text
messages and HTTP responses with media type `application/json`. Binary frames
and other formats retain the 16 MiB limit. Graphs and panels cannot override
the operator's setting.

JSON size depends on the printed values, including padding. A later snapshot
can exceed the limit even when the first fits. Larger frames cost more memory
while Studio buffers, parses and renders the matrix. Studio rejects the entire
oversized frame and stops the subscription, including HTTP polling. Shorten
`time_span` or select binary WebSocket in Layout Editor if the complete
[binary frame](#complete-binary-waterfall-snapshots) fits. Run the edited graph again.

### Complete binary waterfall snapshots

The opt-in WebSocket tuple is `websocket / binary / waterfall-spectrum-binary-v1`.
It requires a sink exposing `binary_snapshot`. Saved JSON contracts and HTTP
are unchanged. The transport carries a complete snapshot on every publication.
All fields are little-endian. The host limit of 16 MiB includes the header.

Studio checks the complete padded frame before submission, even with no panels.
The sink checks the same limit at setup, start and settings changes.
`48 + 4 × rows × columns` must fit in 16 MiB. Multiply `time_span` by
`sample_rate` in float32 and round up to whole FFT frames (at least one row).
Complex input uses `fft_size` columns. Real input uses half that many, rounded
down to at least one. With a 1024-point complex FFT and 5 seconds of history,
838656 Hz fits in 4095 rows. At 838657 Hz the 4096th row pushes the frame
over the limit. Shorten `time_span` or decimate upstream and set `sample_rate`
to the resulting rate. Reduce `fft_size` if a single row exceeds the limit.

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | u32 | Magic 0x34574647 |
| 4 | u16 | Version 1 |
| 6 | u16 | Bit 0 dB (clear means linear power), bit 1 automatic intensity range. Other bits zero. |
| 8, 12 | u32 | Rows and columns |
| 16, 20 | u32 | Valid rows and FFT length |
| 24, 32 | f64 | Sample rate in Hz and first bin center in Hz |
| 40, 44 | f32 | Effective intensity minimum and maximum |
| 48 | f32 array | Exactly rows × columns cells, oldest row first, leading padding ignored |

Each bin advances by sample rate divided by FFT length. Each row advances
by FFT length divided by sample rate. Age is relative to the newest row.
A row is one FFT step even with moving averaging. There are no absolute
timestamps or continuity guarantees across snapshots. On a retune, resize
or reconnect, replace the entire matrix and its axes together.

Frontend routing

- `payloadFormat=waterfall-spectrum-json-v1` routes to the waterfall parser, then into the waterfall canvas renderer.

Canonical fixtures:

- `src/features/application/plotting/runtime/fixtures/waterfall-contract-fixtures.ts`
- `public/demo/waterfall-spectrum-json-v1.normal.json`
- `public/demo/waterfall-spectrum-json-v1.smallest.json`
- `public/demo/waterfall-spectrum-json-v1.malformed.json`
- `examples/studio-blocks-waterfall.gr4s`

Phosphor spectrum validation uses the same `dataset-xy-json-v1` contract as `StudioPowerSpectrumSink` with `persistence=true`; the demo graph is `examples/studio-blocks-sidebands.gr4s`.

These fixtures are used by the TS contract tests and provide canonical payload references for manual payload inspection.

## Metadata precedence

For displayed plot labels:

1. Explicit graph/block plot metadata params (`series_labels`, `x_label`, `y_label`, `plot_title`, etc.)
2. Sink payload metadata
3. Stable defaults (`chN`, `vector`, `sample`, `value`)

Layout metadata never owns these semantics.

## Implementation map

- Contract routing: `src/features/application/plotting/runtime/timeseries-live-runtime.ts`
- Scalar parser: `src/features/graph-editor/runtime/http-time-series.ts`
- Vector/dataset parser: `src/features/application/plotting/runtime/vector-frame.ts`
- Scalar/status renderer: `src/features/workspace/renderers/scalar-status-live-renderer.tsx`
- Plot metadata precedence: `src/features/application/plotting/model/panel-spec.ts`
- Visible-state derivation: `src/features/application/plotting/components/plot-visible-state.ts`

## Failure behavior

Validation failures are explicit and deterministic:

- missing required fields -> error
- wrong type/shape -> error
- unsupported layout/format tokens -> error

Runtime surface behavior:

- malformed payloads become runtime error state with actionable message
- invalid binding remains a separate invalid-binding state

Manual validation path:

1. Run the Studio dev server.
2. Open `examples/studio-blocks-waterfall.gr4s` in Studio.
3. Run the graph.
4. Confirm the waterfall panel renders and scrolls.
5. Hover the waterfall to verify the readout updates.
6. To verify manual color scaling, set `autoscale=false` and adjust `z_min` / `z_max` on the sink, then confirm the waterfall colors change on the next frame.
7. To verify fixed history depth, adjust `time_span` on the sink together with `sample_rate` and confirm the waterfall keeps a fixed row count quantized to the FFT size.
8. Use the TS fixtures above to inspect the exact payload shape and error cases outside the runtime path if needed.
