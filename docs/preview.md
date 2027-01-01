# Try Studio instruments and applications

This source preview puts live plots, reusable controls and the desktop application launcher in one branch. The two demos below synthesize their signals. Neither needs a radio, audio device or third-party extension.

If you already have this preview installed, run the commands from the checkout with its `gr4-studio` on your path. Otherwise start with the [macOS build](#build-on-macos).

## Launch the AM sidebands demo

```sh
gr4-studio examples/studio-blocks-sidebands.gr4s --app
```

One window opens with three plots and live controls. Move **Modulation frequency (Hz)** from 100 to 125. Watch the sidebands move farther apart around the 1.4 kHz carrier. Press **Stop**, then **Start**. The slider should still read 125. Close the window and launch again to return to the saved 100 Hz.

To change the layout, open the same file without `--app`. In **Design**, try **Add Instrument** or detach a plot. Start the graph and switch to **Operate**. Use **Save As** to keep your own copy. Only launch trusted files with `--app` because their blocks run immediately.

## Switch between two workspaces

The [full example](../examples/instrument-sidebands.gr4s) includes the [Spectrum Peak extension](../qualification/spectrum-peak/README.md). Standalone startup checks visible extensions before running. For a clean installation, run this once to create a separate copy with just the built-in instruments. It leaves the original graph and approvals intact.

```sh
node --input-type=module <<'JS'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const graph = JSON.parse(readFileSync('examples/instrument-sidebands.gr4s', 'utf8'));
const studio = graph.metadata.studio;
studio.panels = studio.panels.filter(panel => panel.id !== 'peak');
for (const board of studio.workspaces.boards) {
  board.placements = board.placements.filter(item => item.panelId !== 'peak');
}
mkdirSync('build', { recursive: true });
writeFileSync('build/two-tabs.gr4s', JSON.stringify(graph, null, 2), { flag: 'wx' });
JS
```

```sh
gr4-studio build/two-tabs.gr4s --app --workspace Interference
```

Switch to **RF survey** and back while the graph runs. Both tabs share the same execution. Try **Fit** if a plot extends past the window edge.

For feedback, mention the Studio commit, operating system and example. Which controls felt responsive? Did switching layouts preserve the signal and your settings? What would you change before using this during a live session?

## Build on macOS

Start in an empty directory with a working GNU Radio 4 development SDK. This recipe uses the macOS `lib` layout, plugin ABI 21, registered Basic and Math blocks, and the native dependencies for Studio and Control Plane. Use the SDK's C++23 toolchain, CMake 3.27 or newer, Ninja, Python 3 and Node.js 22 or newer with npm. Set `SDK` to the absolute SDK prefix. Keep that installation in place. The preview links to its runtime libraries and two block plugins.

The live controls use [Control Plane PR #82](https://github.com/gnuradio/gnuradio4-control-plane/pull/82). These commands pin the matching revision and install the preview into a separate directory. Run them in the same shell.

```sh
export SDK=/absolute/path/to/your/gnuradio4/install
export CMAKE_PREFIX_PATH="$SDK${CMAKE_PREFIX_PATH:+:$CMAKE_PREFIX_PATH}"
export GR4_PREFIX_PATH="$PWD/preview-install"
export GNURADIO4_PLUGIN_DIRECTORIES="$PWD/preview-plugins"

git clone --branch preview/instruments-and-applications --single-branch \
  https://github.com/mormj/gnuradio4-studio.git studio
git init control-plane
git -C control-plane fetch --depth=1 https://github.com/gnuradio/gnuradio4-control-plane.git \
  855b8e5e39071aacec8539e16df0ef3a7eb721be
git -C control-plane checkout --detach FETCH_HEAD

mkdir -p "$GR4_PREFIX_PATH/lib" "$GNURADIO4_PLUGIN_DIRECTORIES"
for lib in libgnuradio-blocklib-core.dylib libgnuradio-shared-state.dylib; do
  ln -s "$SDK/lib/$lib" "$GR4_PREFIX_PATH/lib/$lib"
done
for name in Basic Math; do
  ln -s "$SDK/lib/gnuradio-4/plugins/libGr${name}BlocksShared.dylib" "$GNURADIO4_PLUGIN_DIRECTORIES/"
done

cmake -S studio/blocks -B build/blocks -G Ninja \
  -DCMAKE_INSTALL_PREFIX="$GR4_PREFIX_PATH" -DCMAKE_BUILD_TYPE=RelWithAssert \
  -DBUILD_SHARED_LIBS=ON -DENABLE_TESTING=OFF
cmake --build build/blocks --parallel 4 && cmake --install build/blocks
cmake -S control-plane -B build/control-plane -G Ninja \
  -DCMAKE_INSTALL_PREFIX="$GR4_PREFIX_PATH" -DCMAKE_BUILD_TYPE=RelWithAssert \
  -DBUILD_SHARED_LIBS=ON -DENABLE_TESTING=OFF \
  -DGR4CP_PLUGIN_DIRECTORIES="$GR4_PREFIX_PATH/lib/gnuradio-4/plugins"
cmake --build build/control-plane --parallel 4 && cmake --install build/control-plane

cd studio
npm ci
npm run build
export PATH="$GR4_PREFIX_PATH/bin:$PATH"
gr4-studio examples/studio-blocks-sidebands.gr4s --app
```

In a fresh shell, restore the preview's `bin` directory on `PATH` and set `GNURADIO4_PLUGIN_DIRECTORIES` to the absolute path of `preview-plugins`. The launcher adds the Studio plugin itself. Pointing at a second full plugin installation can load duplicate blocks.

## Explore further

- [Instrument placement and binding](instrument-workspaces.md)
- [Building custom editors and visualizations](../DEVELOPER_GUIDE.md)
- [Application arguments, shortcuts and exports](../README.md#run-a-graph-as-a-desktop-application)

A shortcut follows the saved graph. An export includes a snapshot and a dependency manifest. Both need a compatible Studio runtime, blocks and any required extension approvals on the target machine.
