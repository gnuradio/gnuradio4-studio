# Reuse Studio spectrum and phosphor views

A declarative extension associates an independently developed native GR4
producer with Studio's built-in spectrum or phosphor view. Install the native
plugin in the selected runtime and the manifest in the frontend extension
root. This workflow uses manifest schema 1 and Studio API 1.0.

## Producer contract

Use the type ID returned by `GET /blocks`. The plugin must expose writable
reflected `transport` and `endpoint` settings. The Control Plane assigns the
actual loopback endpoint when it creates the session. A producer may support
either or both of the following rows.

| Transport | Descriptor `payloadFormat` | `wire` | `decoderId` |
| --- | --- | --- | --- |
| `http_poll` | `dataset-xy-json-v1` | `json` | `dataset-xy-json-v1` |
| `websocket` | `dataset-xy-json-v1` | `binary` | `spectrum-binary-v1` |

`builtin.spectrum` shows the latest trace. `builtin.phosphor` adds a locally
rendered persistence trail. Both expect frequency in Hz and power in dB.
Use the JSON pairs or the binary layout in the
[Dataset XY and spectrum reference](studio-blocks-payload-contracts.md#dataset-xy-contract).

| Optional semantic key | Reflected type | Meaning and built-in default |
| --- | --- | --- |
| `phosphorIntensity` | Number | Unitless trail intensity multiplier, 1.1 |
| `phosphorDecayMs` | Number | Trail decay time in milliseconds, 1024 |
| `autoscale` | Boolean | Automatic Y bounds, true |
| `powerMinDb` | Number | Lower manual bound in dB, optional |
| `powerMaxDb` | Number | Upper manual bound in dB, optional |

No semantic mappings are required. Manual scaling uses both finite bounds in ascending order. Provide an object with `parameter`,
`default`, or both for each mapped key. `parameter` names an exact reflected
field of the corresponding scalar type. `default` is a literal fallback.
Studio reads the resolved graph value and reflected authoring default.
The graph owns the native settings. Each panel owns its styling and
layout. Mapping a setting does not make it writable at runtime or add
a live control.

## Package and enable

Choose an [extension root for your frontend deployment](custom-visualization-extensions.md#deployment).
Install the native plugin on the native Control Plane with which that
frontend is configured to run. Use the following directory structure.

```text
<extension-root>/
  index.json
  org.example.spectrum/
    1.0.0/
      manifest.json
```

`index.json` for a fresh root

```json
{
  "schemaVersion": 1,
  "enabled": [{ "id": "org.example.spectrum", "version": "1.0.0" }]
}
```

`org.example.spectrum/1.0.0/manifest.json`

```json
{
  "schemaVersion": 1,
  "id": "org.example.spectrum",
  "version": "1.0.0",
  "studioApi": { "major": 1, "minMinor": 0 },
  "bindings": [
    {
      "id": "trail",
      "blockType": "gr::example::SpectrumSink<float32>",
      "visualization": "builtin.phosphor",
      "title": "Receiver spectrum",
      "contracts": [
        {
          "transport": "websocket",
          "payloadFormat": "dataset-xy-json-v1",
          "wire": "binary",
          "decoderId": "spectrum-binary-v1"
        }
      ],
      "parameters": {
        "phosphorDecayMs": { "parameter": "trail_ms", "default": 750 }
      }
    }
  ]
}
```

Use lowercase reverse-DNS package IDs and a numeric `MAJOR.MINOR.PATCH`
version. Keep local binding IDs stable across compatible releases.
Each binding selects one published visualization and one exact block
type. Add another binding with a different ID to publish another view.
Independent providers can publish distinct bindings for the same
external block. The prefix `builtin.` and first-party producer
registrations are reserved. Use an [executable visualization binding](custom-visualization-extensions.md#use-an-existing-studio-producer)
to add a package-qualified view to a first-party snapshot producer.

For an existing root, add or replace only this package's row in
`index.json` and preserve other enabled packages. Keep previously installed
versions in their own directories. Use a single enabled row per package ID.
The operator edits this index entry directly. The SDK approval helper applies
to executable schema 2 packages. Reload Studio to apply the updated index.

## Author in Studio

1. Add the native block from **Block Catalog** and connect it in the graph.
2. In **Design** → **Instrument Library** → **Visualizations**, choose the view and then the block. For a new producer
   declaration, choose the transport and review the contracts. If packages
   disagree on that transport, choose a contract from the listed providers.
   Click **Accept stream and add
   visualization**. Studio saves unambiguous contracts and any conflicting
   contracts you resolved before accepting.
3. Choose another association and click **Add visualization** to add a
   different view. Select an instrument under **Bound Instruments** and use **Duplicate** for another copy. Drag the panes and use **Plot style** to edit each copy.
4. Save the `.gr4s` document, then run and open the application display.

To extend a saved producer, open **Design** → **Instrument Library** → **Advanced** → **Transport contracts…** and choose the block and transport. Choose a contract if the providers disagree, then click
**Add transport contract**. This adds only the selected transport and
preserves the saved contracts and panels. Set the block's `transport`
parameter in Block Properties to switch the active transport.

See [disable and restore a package](custom-visualization-extensions.md#install-and-approve)
for how the enabled index affects saved panels. The
[standalone spectrum producer](../qualification/declarative-spectrum/README.md)
includes both associations and deterministic spectrum data.
