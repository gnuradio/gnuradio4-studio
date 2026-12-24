# Standalone spectrum peak widget

Build and install a widget for `gr::studio::StudioPowerSpectrumSink<float32>`.
The runtime supplies the existing Studio block. The widget displays the
strongest bin over HTTP polling or WebSocket.

## Build

Copy this directory to an independent project location. Use Node.js 22 and
place the Studio Visualization SDK tarball in the project directory. Get it
from the Studio release assets or run `npm ci && npm pack ./sdk` in a Studio checkout
and copy the resulting tarball. From the copied project, run

```sh
npm install --save-dev ./gnuradio-studio-visualization-sdk-1.3.0.tgz
npm run build
npm test
```

## Install and approve

Create a fresh extension root for Vite development. Run the following from
the copied project after reviewing the manifest and compiled module.

```sh
EXTENSION_ROOT="$(mktemp -d)"
PACKAGE_ID="org.gnuradio.spectrum-peak"
PACKAGE_VERSION="1.0.0"

mkdir -p "$EXTENSION_ROOT/$PACKAGE_ID"
cp -R "dist/studio-extensions/$PACKAGE_ID/$PACKAGE_VERSION" "$EXTENSION_ROOT/$PACKAGE_ID/"
npx --offline gr4-approve-visualization "$EXTENSION_ROOT" "$PACKAGE_ID" "$PACKAGE_VERSION"
printf 'Vite extension root: %s\n' "$EXTENSION_ROOT"
```

The helper creates the enabled index with the approved SHA-256 hashes.
The installed tree is

```text
<extension-root>/
├── index.json
└── org.gnuradio.spectrum-peak/
    └── 1.0.0/
        ├── manifest.json
        └── peak.mjs
```

For an existing root, install the new version alongside older versions
and run the helper against that root. It updates this package's enabled row
and retains other packages. Review and reapprove changed files. For Electron,
use the installed application's user data `extensions` directory. For static
web, use the directory served as `studio-extensions/` beside the frontend
entry page. The Studio checkout's `docs/custom-visualization-extensions.md`
covers deployment and package limits.

## Use in Studio

With Studio blocks installed in the native Control Plane, start Vite from the
Studio checkout with dependencies installed. Use the extension root printed
above and the address of that Control Plane. For example, in the same shell
with `EXTENSION_ROOT` set and the native server listening on port 8080, run

```sh
GR4_STUDIO_EXTENSION_DIR="$EXTENSION_ROOT" \
  VITE_CONTROL_PLANE_BASE_URL=http://127.0.0.1:8080 \
  VITE_CONTROL_PLANE_TRANSPORT= \
  npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open `examples/studio-blocks-sidebands.gr4s` from the Studio checkout.
In **Layout Editor**, choose the `spectrum` block and **Spectrum peak**,
then click **Add visualization**. Run to see the readout beside the built-in
spectrum plot. To try polling, set the spectrum sink's transport to
`http_poll` and run again.

## Test in a browser

Use Chrome, a disposable native Control Plane and extension root, and
the Vite setup above. From the Studio checkout, run

```sh
STUDIO_URL=http://127.0.0.1:5173 GR4_STUDIO_EXTENSION_DIR="$EXTENSION_ROOT" \
  node scripts/spectrum-peak-acceptance.mjs
```

The check temporarily disables and restores the widget in the index. It checks
both transports, shared delivery with the built-in view, save and reopen,
and identical native submissions.

The example is [MIT-licensed](LICENSE).
