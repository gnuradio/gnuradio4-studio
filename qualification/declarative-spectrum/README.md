# Standalone declarative spectrum producer

This standalone CMake project uses the installed GR4 SDK, Boost headers,
and the normal native plugin registry. Copy the project to an independent
directory. The project builds against the GR4 SDK alone.

## Build and install the producer

Select the compiler and standard library used for the installed GR4 SDK.
Activate that SDK or set `CMAKE_PREFIX_PATH`. Build and install into a
separate native prefix.

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_PREFIX_PATH=/path/to/gr4-sdk -DCMAKE_INSTALL_PREFIX=/path/to/native-prefix
cmake --build build
cmake --install build
export GNURADIO4_PLUGIN_DIRECTORIES="/path/to/native-prefix/lib/gnuradio-4/plugins${GNURADIO4_PLUGIN_DIRECTORIES:+:${GNURADIO4_PLUGIN_DIRECTORIES}}"
```

Restart the Control Plane with that environment. Check for
`gr::qualification::SpectrumSink<float32>` in the block catalog.

## Enable the built-in views

Set `EXTENSION_ROOT` to the frontend directory that contains `index.json`.
For Vite, set `GR4_STUDIO_EXTENSION_DIR` to that root at startup and use
`VITE_CONTROL_PLANE_BASE_URL` to connect to the native runtime with WASM
transport disabled. For installed Electron use the application's user data
`extensions` directory. For static native-backed web use the directory served
as `studio-extensions/` relative to the frontend entry page. See
`docs/custom-visualization-extensions.md` in the Studio checkout for deployment.

From the example directory, copy the manifest into the matching package
and version directories. For a fresh Vite extension root, run

```sh
EXTENSION_ROOT="$(mktemp -d)"
PACKAGE_ID="org.gnuradio.qualification-spectrum"
mkdir -p "$EXTENSION_ROOT/$PACKAGE_ID"
cp -R "studio-extensions/$PACKAGE_ID/1.0.0" "$EXTENSION_ROOT/$PACKAGE_ID/"
cp studio-extensions/index.json "$EXTENSION_ROOT/index.json"
```

For an existing extension root, copy only the package version directory.
Merge the enabled row from the sample index into the existing `enabled`
array, replacing any row with the same package ID and keeping the other
packages. This schema 1 package is enabled by the index entry. Reload Studio
to use it.

## Use in Studio

Open `source.gr4s`, add `gr::qualification::SpectrumSink<float32>` from the
catalog, and connect the existing ConstantSource output to the sink input. Use the
Layout Editor to accept the stream declaration and add Spectrum and
Phosphor spectrum. The producer consumes samples and publishes a fixed
test spectrum every 100 ms on WebSocket or on demand over HTTP.

| Frequency (Hz) | Power (dB) |
| ---: | ---: |
| 800 | −90 |
| 900 | −60 |
| 1000 | −20 |
| 1100 | −60 |
| 1200 | −90 |

The phosphor binding maps `trail_strength` and `trail_lifetime_ms`.
The producer binds only to the managed loopback URL. It supports one
active client and starts or stops the listener with the block.

## Test in a browser

To exercise the user workflow from an existing browser deployment,
start an isolated native runtime and run the following from the Studio
checkout. The script opens a disposable Chrome profile and uses the
existing editor controls.

```sh
STUDIO_URL=http://127.0.0.1:5173 node scripts/declarative-visualization-acceptance.mjs http_poll
STUDIO_URL=http://127.0.0.1:5173 node scripts/declarative-visualization-acceptance.mjs websocket
```

Set `STUDIO_SAVED_GRAPH` and `STUDIO_SUBMISSION` to keep the authored
graph and native YAML. For `missing` or `restore`, pass the saved graph
through `STUDIO_QUALIFICATION_GRAPH` and the original YAML through
`STUDIO_SUBMISSION`. Toggle only the enabled index between these runs.
For an isolated Electron window with the source document already open,
use its loopback DevTools port in `STUDIO_DEVTOOLS_PORT`. Set
`STUDIO_QUALIFICATION_GRAPH` to that document's writable backing path
when collecting the saved graph.
