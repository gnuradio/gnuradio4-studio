# Independent constellation-density example

This example builds with an installed GR4 C++ SDK and a local tarball of
the public Studio SDK. Copy the directory to an independent project
location. Use a GR4-compatible C++23 toolchain, CMake, Ninja, Boost
headers, and Node.js 22. Place the SDK tarball in the copied project.
Get it from the Studio release assets or run `npm ci && npm pack ./sdk` from the
Studio checkout. Run the following commands from the copied project.

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_PREFIX_PATH=/path/to/gr4-sdk -DCMAKE_INSTALL_PREFIX=/path/to/native-prefix
cmake --build build
ctest --test-dir build --output-on-failure
cmake --install build
npm install --save-dev typescript@~5.7.3 ./gnuradio-studio-visualization-sdk-1.3.0.tgz
npm run build
npm test
```

## Install a prebuilt widget without Node

Build the frontend once on the packaging machine. Distribute the version
directory including its license beside the native sources. On the target,
configure the native project as above and set the optional directory before
installing the widget component.

```sh
cmake -S . -B build -DWIDGET_DIR="$PWD/dist/studio-extensions/org.gnuradio.density/1.0.0"
cmake --install build --component widget
```

The default location is `<prefix>/share/studio-extensions`. The component
derives paths from the manifest. No index is created. The operator can
review, approve and transfer the resulting root separately. Native-only
builds omit `WIDGET_DIR` and have no frontend tool dependency.

## Install and approve

Include the installed plugin directory in `GNURADIO4_PLUGIN_DIRECTORIES`
and restart the native Control Plane with that environment.

```sh
export GNURADIO4_PLUGIN_DIRECTORIES="/path/to/native-prefix/lib/gnuradio-4/plugins${GNURADIO4_PLUGIN_DIRECTORIES:+:${GNURADIO4_PLUGIN_DIRECTORIES}}"
```

In the copied Node project, review the manifest and compiled widget.
Set `EXTENSION_ROOT` to the frontend extension root. This example uses a
fresh Vite development directory.

```sh
EXTENSION_ROOT="$(mktemp -d)"
mkdir -p "$EXTENSION_ROOT/org.gnuradio.density"
cp -R dist/studio-extensions/org.gnuradio.density/1.0.0 "$EXTENSION_ROOT/org.gnuradio.density/"
npx --offline gr4-approve-visualization "$EXTENSION_ROOT" org.gnuradio.density 1.0.0
```

The installed tree is

```text
<extension-root>/
├── index.json
└── org.gnuradio.density/
    └── 1.0.0/
        ├── LICENSE
        ├── manifest.json
        └── density.mjs
```

For an existing root, keep installed versions and let the approval helper
update this package's index entry. Review and reapprove changed files.
For Electron or static web, use the deployment's extension root as described
in the Studio checkout's `docs/custom-visualization-extensions.md`.

## Use in Studio

Open `density.gr4s` to run the completed graph. To build the layout yourself,
open `source.gr4s`, add `gr::density::DensitySink<complex<float32>>` from
**Block Catalog**, and connect the source to it. In **Layout Editor**,
accept the proposed WebSocket stream, add the density and peak views,
and duplicate density.

Run the graph, choose different color maps or scaling modes for each density
copy, and save. Stage 8192 in the integration field and read it back.
The four populated bins rise from 1024 to 2048 samples each.

## Test in a browser

Start a disposable native Control Plane with the density plugin and
Studio blocks installed. From the Studio checkout with dependencies
installed and `EXTENSION_ROOT` set, start Vite with the approved density
package and the native Control Plane URL. For a Control Plane listening on
port 8080, run

```sh
GR4_STUDIO_EXTENSION_DIR="$EXTENSION_ROOT" \
  VITE_CONTROL_PLANE_BASE_URL=http://127.0.0.1:8080 \
  VITE_CONTROL_PLANE_TRANSPORT= \
  npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

In another terminal at the checkout root, leave `STUDIO_QUALIFICATION_GRAPH`
and `STUDIO_DEVTOOLS_PORT` unset and run these browser checks with Chrome
installed.

```sh
STUDIO_URL=http://127.0.0.1:5173 node scripts/custom-visualization-acceptance.mjs websocket
STUDIO_URL=http://127.0.0.1:5173 node scripts/custom-visualization-acceptance.mjs coexist
```

The WebSocket check starts with `source.gr4s` and exercises authoring.
The coexistence check starts with `density.gr4s` and adds a built-in
series sink and panel in memory. It checks two native streams and three
canvases in the same display.

## Density wire v1

The plugin publishes a complete 64 by 64 histogram at most ten times
per second. It consumes the Complex IQ stream and owns its loopback
WebSocket listener. The deterministic test source cycles through the
four QPSK points with coordinates ±1. The sink maps I and Q in
[−2, +2] to grid coordinates and clamps endpoints. The stored first row
represents low Q. The Canvas reverses rows for display.

| Offset | Little endian encoding |
| --- | --- |
| 0 | u32 magic `0x534e4544` |
| 4 | u16 version `1` |
| 6 | u16 side length `64` |
| 8 | u32 integration samples in this frame |
| 12 | u32 sequence |
| 16 | 4096 row-major u32 bin counts |

The two `golden/*.bin` fixtures are shared by native and frontend tests.
This example is licensed under MIT. See the SDK tarball's LICENSE.
