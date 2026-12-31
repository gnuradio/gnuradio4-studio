// SPDX-License-Identifier: MIT

#pragma once

#include <gnuradio-4.0/Block.hpp>
#include <gnuradio-4.0/BlockRegistry.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <complex>
#include <concepts>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <limits>
#include <mutex>
#include <optional>
#include <span>
#include <cstdio>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gnuradio-4.0/algorithm/fourier/fft.hpp>
#include <gnuradio-4.0/algorithm/fourier/fft_common.hpp>
#include <gnuradio-4.0/algorithm/fourier/window.hpp>
#include <gnuradio-4.0/studio/SpectrumAxis.hpp>
#include <gnuradio-4.0/studio/StudioHttpSnapshot.hpp>
#include <gnuradio-4.0/studio/StudioWebSocketTransport.hpp>

namespace gr::studio {

namespace detail {

template<typename T>
concept SupportedWaterfallSample = std::same_as<T, float> || std::same_as<T, std::complex<float>>;

enum class WaterfallTransport {
    http_snapshot,
    http_poll,
    websocket,
};

template<SupportedWaterfallSample T>
class WaterfallWindow {
public:
    using value_type = float;
    using complex_type = std::complex<value_type>;
    using fft_type = gr::algorithm::FFT<T, complex_type>;

    [[nodiscard]] static constexpr const char* sampleTypeName() noexcept {
        if constexpr (std::same_as<T, float>) {
            return "float32";
        } else {
            return "complex64";
        }
    }

    static constexpr std::size_t binaryHeader = 48UZ;
    static constexpr std::size_t binaryCells = (16UZ * 1024 * 1024 - binaryHeader) / sizeof(float);
    static constexpr auto binarySizeError = "Binary waterfall exceeds the 16 MiB snapshot limit. Shorten time_span or decimate upstream. "
                                            "Reduce fft_size if a single row exceeds the limit.";

    [[nodiscard]] static bool fitsBinarySnapshot(double rows, std::size_t columns) noexcept {
        return columns && rows <= binaryCells / columns;
    }

    [[nodiscard]] static bool fitsBinarySettings(std::size_t fftSize, float timeSpan, float sampleRate) noexcept {
        fftSize = std::max(1UZ, fftSize);
        return fitsBinarySnapshot(historyRowsFor(fftSize, timeSpan, sampleRate), spectrumSize(fftSize));
    }

    static bool fitsRows(std::size_t fft, float span, float rate) {
        const auto rows = historyRowsFor(fft, span, rate);
        return rows <= 65536. && rows <= (16UZ * 1024 * 1024 - rowHeader) / sizeof(float) / spectrumSize(fft);
    }

    void configure(std::size_t fft_size, std::size_t num_averages, float time_span, float sample_rate, gr::algorithm::window::Type window, bool output_in_db, double center_freq = 0.0F) {
        std::lock_guard lock(_mutex);
        _fftSize = std::max<std::size_t>(1UZ, fft_size);
        _numAverages = std::max<std::size_t>(1UZ, num_averages);
        _historyRows = static_cast<std::size_t>(historyRowsFor(_fftSize, time_span, sample_rate));
        _timeSpanSamples = _historyRows * _fftSize;
        _sampleRate = sample_rate > 0.0F ? sample_rate : 1.0F;
        _centerFreq = center_freq;
        _windowType = window;
        _windowName = std::string(magic_enum::enum_name(window));
        _outputInDb = output_in_db;

        rebuildWindowLocked();

        _fftInput.assign(_fftSize, T{});
        _fftOutput.assign(_fftSize, complex_type{});
        const auto columns = spectrumSize(_fftSize);
        _currentSpectrum.assign(columns, value_type{});
        _spectrumSum.assign(columns, value_type{});
        _averagedSpectrum.assign(columns, value_type{});
        _averagingHistory.clear();
        _frequencies = spectrumAxis(columns, _fftSize, _sampleRate, _centerFreq, gr::meta::complex_like<T>);
        _history.clear();
        _bounds.clear();
        _end = 0;
        ++_epoch;
    }

    void configureColorScale(bool autoscale, value_type z_min, value_type z_max) {
        std::lock_guard lock(_mutex);
        _autoscale = autoscale;
        _zMin = z_min;
        _zMax = z_max;
    }

    void processFrame(std::span<const T> input) {
        if (input.size() != _fftSize) {
            return;
        }

        std::lock_guard lock(_mutex);
        if (_fftInput.size() != _fftSize) {
            _fftInput.assign(_fftSize, T{});
        }
        if (_window.size() != _fftSize) {
            rebuildWindowLocked();
        }

        std::copy_n(input.begin(), static_cast<std::ptrdiff_t>(_fftSize), _fftInput.begin());
        for (std::size_t index = 0UZ; index < _fftSize; ++index) {
            if constexpr (gr::meta::complex_like<T>) {
                _fftInput[index].real(_fftInput[index].real() * _window[index]);
                _fftInput[index].imag(_fftInput[index].imag() * _window[index]);
            } else {
                _fftInput[index] *= _window[index];
            }
        }

        _fftOutput = _fftImpl.compute(_fftInput);

        const bool computeFullSpectrum = gr::meta::complex_like<T>;
        // fills _currentSpectrum in place; it refuses only an empty input, and _fftSize is 1 at least
        static_cast<void>(gr::algorithm::fft::computeMagnitudeSpectrum(
            _fftOutput,
            _currentSpectrum,
            gr::algorithm::fft::ConfigMagnitude{
                .computeHalfSpectrum = !computeFullSpectrum,
                .outputInDb = false,
                .shiftSpectrum = computeFullSpectrum,
            }));

        const value_type normalization = static_cast<value_type>(1.0F);
        std::ranges::transform(_currentSpectrum, _currentSpectrum.begin(), [normalization](const value_type magnitude) {
            return (magnitude * magnitude) * normalization;
        });

        if (_averagingHistory.size() == _numAverages) {
            const auto& oldest = _averagingHistory.front();
            for (std::size_t index = 0UZ; index < _spectrumSum.size(); ++index) {
                _spectrumSum[index] -= oldest[index];
            }
            _averagingHistory.pop_front();
        }

        if (_spectrumSum.size() != _currentSpectrum.size()) {
            _spectrumSum.assign(_currentSpectrum.size(), value_type{});
        }

        if (_history.size() == _historyRows) {
            _history.pop_front();
            _bounds.pop_front();
        }

        _averagingHistory.push_back(_currentSpectrum);
        for (std::size_t index = 0UZ; index < _currentSpectrum.size(); ++index) {
            _spectrumSum[index] += _currentSpectrum[index];
        }

        const value_type denominator = static_cast<value_type>(_averagingHistory.size());
        _averagedSpectrum.resize(_currentSpectrum.size());
        for (std::size_t index = 0UZ; index < _currentSpectrum.size(); ++index) {
            _averagedSpectrum[index] = _spectrumSum[index] / denominator;
        }
        _history.push_back(_displaySpectrumLocked());
        _bounds.push_back(std::ranges::minmax(_history.back()));
        ++_end;
    }

    struct Cursor {
        std::uint64_t epoch{};
        std::uint64_t end{};
    };
    static constexpr std::size_t rowHeader = 80UZ;
    // A reader always advances to the newest complete FFT. A lag beyond retention
    // forces a complete reset and explicitly counts unrecoverable rows.
    void readRows(Cursor& cursor, std::string& out) const {
        std::lock_guard lock(_mutex);
        out.clear();
        if (_history.empty() || (cursor.epoch == _epoch && cursor.end == _end)) return;
        const auto oldest = _end - _history.size();
        const bool reset = cursor.epoch != _epoch || cursor.end < oldest;
        const auto lost = reset && cursor.epoch == _epoch ? oldest - cursor.end : 0;
        const auto count = reset ? _history.size() : static_cast<std::size_t>(_end - cursor.end);
        const bool automatic = _autoscale || !std::isfinite(_zMin) || !std::isfinite(_zMax) || _zMax < _zMin;
        auto lo = _zMin, hi = _zMax;
        if (automatic) {
            lo = _bounds.front().min;
            hi = _bounds.front().max;
            for (const auto& bounds : _bounds) {
                lo = std::min(lo, bounds.min);
                hi = std::max(hi, bounds.max);
            }
        }
        const auto columns = _frequencies.size();
        out.reserve(rowHeader + count * columns * sizeof(float));
        appendLittleEndian(out, std::uint32_t{0x35574647});
        appendLittleEndian(out, std::uint16_t{1});
        appendLittleEndian(out, static_cast<std::uint16_t>((_outputInDb ? 1 : 0) | (automatic ? 2 : 0) | (reset ? 4 : 0)));
        appendLittleEndian(out, static_cast<std::uint32_t>(_historyRows));
        appendLittleEndian(out, static_cast<std::uint32_t>(columns));
        appendLittleEndian(out, static_cast<std::uint32_t>(count));
        appendLittleEndian(out, static_cast<std::uint32_t>(_fftSize));
        appendLittleEndian(out, static_cast<double>(_sampleRate));
        appendLittleEndian(out, _frequencies.front());
        appendLittleEndian(out, lo);
        appendLittleEndian(out, hi);
        appendLittleEndian(out, _epoch);
        appendLittleEndian(out, _end);
        appendLittleEndian(out, lost);
        appendLittleEndian(out, static_cast<std::uint32_t>(_numAverages));
        appendLittleEndian(out, std::uint32_t{0});
        for (auto i = _history.size() - count; i < _history.size(); ++i) {
            const auto& row = _history[i];
            if constexpr (std::endian::native == std::endian::little) {
                out.append(reinterpret_cast<const char*>(row.data()), row.size() * sizeof(float));
            } else {
                for (float cell : row) appendLittleEndian(out, cell);
            }
        }
        cursor = {_epoch, _end};
    }

    struct Snapshot {
        std::vector<double> frequencies;
        std::deque<std::vector<float>> history;
        std::size_t fftSize, numAverages, historyRows, timeSpanSamples;
        float sampleRate;
        std::string window;
        bool outputInDb, autoscale;
        float zMin, zMax;
    };

    [[nodiscard]] Snapshot capture() const {
        std::lock_guard lock(_mutex);
        return {_frequencies, _history, _fftSize, _numAverages, _historyRows, _timeSpanSamples,
                _sampleRate, _windowName, _outputInDb, _autoscale, _zMin, _zMax};
    }

    [[nodiscard]] std::string snapshotJson() const { return serialize(capture(), false); }

    [[nodiscard]] std::string serialize(const Snapshot& snapshot, bool binary) const {
        const auto& [frequencies, history, fftSize, numAverages, historyRows, timeSpanSamples, sampleRate,
                     window, outputInDb, autoscale, zMin, zMax] = snapshot;
        const bool automatic = autoscale || !std::isfinite(zMin) || !std::isfinite(zMax) || zMax < zMin;
        const auto [resolvedMinValue, resolvedMaxValue] = _resolveColorScaleLocked(history, frequencies.size(), autoscale, zMin, zMax);
        const value_type effectiveTimeSpan = sampleRate > 0.0F ? static_cast<value_type>(timeSpanSamples) / sampleRate : 0.0F;

        const std::size_t rows = frequencies.empty() ? 0UZ : historyRows;
        const std::size_t columns = frequencies.size();
        const auto padding = rows - history.size();
        if (binary) {
            // Complete oldest-first snapshot. See waterfall-spectrum-binary-v1.
            if (!fitsBinarySnapshot(rows, columns)) {
                throw gr::exception(binarySizeError);
            }
            std::string out;
            out.reserve(binaryHeader + rows * columns * sizeof(float));
            appendLittleEndian(out, std::uint32_t{0x34574647});
            appendLittleEndian(out, std::uint16_t{1});
            appendLittleEndian(out, static_cast<std::uint16_t>((outputInDb ? 1 : 0) | (automatic ? 2 : 0)));
            appendLittleEndian(out, static_cast<std::uint32_t>(rows));
            appendLittleEndian(out, static_cast<std::uint32_t>(columns));
            appendLittleEndian(out, static_cast<std::uint32_t>(history.size()));
            appendLittleEndian(out, static_cast<std::uint32_t>(fftSize));
            appendLittleEndian(out, static_cast<double>(sampleRate));
            appendLittleEndian(out, frequencies.front());
            appendLittleEndian(out, resolvedMinValue);
            appendLittleEndian(out, resolvedMaxValue);
            out.resize(binaryHeader + padding * columns * sizeof(float), '\0');
            for (const auto& row : history) {
                if constexpr (std::endian::native == std::endian::little) {
                    out.append(reinterpret_cast<const char*>(row.data()), row.size() * sizeof(float));
                } else {
                    for (float cell : row) appendLittleEndian(out, cell);
                }
            }
            return out;
        }

        std::ostringstream os;
        os.precision(9);
        os << "{\"payload_format\":\"waterfall-spectrum-json-v1\",";
        os << "\"layout\":\"waterfall_matrix\",";
        os << "\"rows\":" << rows << ",";
        os << "\"valid_rows\":" << history.size() << ",";
        os << "\"range_auto\":" << (automatic ? "true" : "false") << ",";
        os << "\"columns\":" << columns << ",";
        os << "\"sample_type\":\"" << sampleTypeName() << "\",";
        os << "\"axis_name\":\"Frequency\",";
        os << "\"axis_unit\":\"Hz\",";
        os << "\"signal_name\":\"Waterfall\",";
        os << "\"signal_unit\":\"" << (outputInDb ? "dB" : "power") << "\",";
        os << "\"fft_size\":" << fftSize << ",";
        os << "\"num_averages\":" << numAverages << ",";
        os << "\"time_span\":" << effectiveTimeSpan << ",";
        os << "\"sample_rate\":" << sampleRate << ",";
        os << "\"history_rows\":" << historyRows << ",";
        os << "\"window\":\"" << escapeJson(window) << "\",";
        os << "\"output_in_db\":" << (outputInDb ? "true" : "false") << ",";
        os << "\"autoscale\":" << (autoscale ? "true" : "false") << ",";
        os << "\"z_min\":" << zMin << ",";
        os << "\"z_max\":" << zMax << ",";
        os << "\"min_value\":" << resolvedMinValue << ",";
        os << "\"max_value\":" << resolvedMaxValue << ",";
        os << "\"color_map\":\"turbo\",";
        os.precision(17);
        os << "\"frequencies\":[";
        for (std::size_t index = 0UZ; index < columns; ++index) {
            if (index > 0UZ) {
                os << ',';
            }
            os << frequencies[index];
        }
        os << "],";
        os << "\"data\":[";
        os.precision(9);
        // Oldest first, with unfilled time preceding the first real row.

        for (std::size_t row = 0; row < rows; ++row) {
            if (row > 0) {
                os << ',';
            }
            os << '[';
            for (std::size_t column = 0; column < columns; ++column) {
                if (column > 0) {
                    os << ',';
                }
                os << (row < padding ? resolvedMinValue : history[row - padding][column]);
            }
            os << ']';
        }
        os << "]}";
        return os.str();
    }

private:
    [[nodiscard]] static std::size_t spectrumSize(std::size_t fftSize) noexcept {
        return gr::meta::complex_like<T> ? fftSize : std::max(1UZ, fftSize / 2UZ);
    }

    void rebuildWindowLocked() {
        // create() refuses a Kaiser window of one sample: it throws, or it returns an error and leaves the window of ones
        _window.assign(_fftSize, value_type{1});
        static_cast<void>(gr::algorithm::window::create(_window, _windowType));
    }

    [[nodiscard]] std::vector<value_type> _displaySpectrumLocked() const {
        if (_averagedSpectrum.empty()) {
            return {};
        }

        if (! _outputInDb) {
            return _averagedSpectrum;
        }

        std::vector<value_type> display = _averagedSpectrum;
        constexpr value_type minimumPower = static_cast<value_type>(1.0e-16F);
        for (auto& value : display) {
            const value_type clamped = std::max(value, minimumPower);
            value = static_cast<value_type>(10.0F) * std::log10(clamped);
        }
        return display;
    }

    [[nodiscard]] std::pair<value_type, value_type> _minMaxLocked(
        const std::deque<std::vector<value_type>>& history,
        std::size_t columns) const {
        value_type minValue = std::numeric_limits<value_type>::infinity();
        value_type maxValue = -std::numeric_limits<value_type>::infinity();
        for (const auto& row : history) {
            for (std::size_t index = 0UZ; index < std::min(columns, row.size()); ++index) {
                minValue = std::min(minValue, row[index]);
                maxValue = std::max(maxValue, row[index]);
            }
        }
        if (!std::isfinite(minValue) || !std::isfinite(maxValue)) {
            minValue = 0.0F;
            maxValue = 1.0F;
        }
        return {minValue, maxValue};
    }

    [[nodiscard]] std::pair<value_type, value_type> _resolveColorScaleLocked(
        const std::deque<std::vector<value_type>>& history,
        std::size_t columns,
        bool autoscale,
        value_type zMin,
        value_type zMax) const {
        const bool manualRangeValid = std::isfinite(zMin) && std::isfinite(zMax) && zMax >= zMin;
        if (!autoscale && manualRangeValid) {
            return {zMin, zMax};
        }

        if (!history.empty()) {
            const auto [minValue, maxValue] = _minMaxLocked(history, columns);
            if (std::isfinite(minValue) && std::isfinite(maxValue)) {
                return {minValue, maxValue};
            }
        }

        if (manualRangeValid) {
            return {zMin, zMax};
        }

        return {0.0F, 1.0F};
    }

    [[nodiscard]] static double historyRowsFor(std::size_t fftSize, float timeSpan, float sampleRate) noexcept {
        // Multiply in float32, then round up to whole frames without converting
        // an unbounded sample count to size_t before the binary budget check.
        const float samples = std::max(0.0F, timeSpan) * (sampleRate > 0.0F ? sampleRate : 1.0F);
        return std::max(1.0, std::ceil(static_cast<double>(samples) / fftSize));
    }

    mutable std::mutex _mutex;
    std::size_t _fftSize = 1024UZ;
    std::size_t _numAverages = 8UZ;
    std::size_t _timeSpanSamples = 262144UZ;
    std::size_t _historyRows = 256UZ;
    float _sampleRate = 1.0F;
    double _centerFreq = 0.0F;
    std::string _windowName = std::string(magic_enum::enum_name(gr::algorithm::window::Type::blackman_harris));
    bool _outputInDb = true;
    gr::algorithm::window::Type _windowType = gr::algorithm::window::Type::blackman_harris;
    fft_type _fftImpl{};
    std::vector<value_type> _window{};
    std::vector<T> _fftInput{};
    std::vector<complex_type> _fftOutput{};
    std::vector<value_type> _currentSpectrum{};
    std::vector<value_type> _spectrumSum{};
    std::vector<value_type> _averagedSpectrum{};
    std::vector<double> _frequencies{};
    std::deque<std::vector<value_type>> _averagingHistory{};
    std::deque<std::vector<value_type>> _history{};
    std::deque<std::ranges::minmax_result<float>> _bounds;
    std::uint64_t _epoch{}, _end{};
    bool _autoscale = true;
    value_type _zMin = 0.0F;
    value_type _zMax = 1.0F;
};

inline bool isHttpTransport(const WaterfallTransport transport) {
    return transport == WaterfallTransport::http_snapshot || transport == WaterfallTransport::http_poll;
}

inline bool isWebSocketTransport(const WaterfallTransport transport) {
    return transport == WaterfallTransport::websocket;
}

inline bool isWebSocketTransport(const std::string& transport) {
    return transport == "websocket";
}

} // namespace detail

GR_REGISTER_BLOCK("gr::studio::StudioWaterfallSink", gr::studio::StudioWaterfallSink, ([T]), [ float, std::complex<float> ])

template<detail::SupportedWaterfallSample T>
struct StudioWaterfallSink : Block<StudioWaterfallSink<T>> {
    using Description = Doc<"@brief Studio waterfall sink with FFT windowing and bounded history.">;

    PortIn<T> in;

    struct Settings {
        Annotated<detail::WaterfallTransport, Doc<"Connection method">> transport = detail::WaterfallTransport::websocket;
#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
        Annotated<bool, Doc<"Publish waterfall-rows-binary-v1 over WebSocket">> incremental_rows = false;
#endif
        Annotated<bool, Doc<"Publish complete waterfall-spectrum-binary-v1 WebSocket snapshots">> binary_snapshot = false;
        Annotated<std::string, Doc<"Transport endpoint URL/path">> endpoint = "http://127.0.0.1:18085/snapshot";
        Annotated<std::uint32_t, Doc<"Display update interval in milliseconds; independent of the input sample rate">> update_ms = 50U;
        Annotated<gr::Size_t, Doc<"FFT size used for each spectrum frame">> fft_size = 1024UZ;
        Annotated<gr::Size_t, Doc<"Sliding average length in FFT frames; one history row is added per FFT frame">> num_averages = 8UZ;
        Annotated<float, Doc<"History duration in seconds, rounded up to whole FFT frames">> time_span = 5.0F;
        Annotated<gr::algorithm::window::Type, Doc<"FFT window function">> window = gr::algorithm::window::Type::blackman_harris;
        Annotated<float, Doc<"Input sample rate in Hz">> sample_rate = 48000.0F;
        Annotated<double, Doc<"Center frequency in Hz added to the frequency axis">> center_freq = 0.0F;
        Annotated<bool, Doc<"Render the waterfall history in dB">> output_in_db = true;
        Annotated<bool, Doc<"Automatically derive the waterfall colormap range from live data">> autoscale = true;
        Annotated<float, Doc<"Minimum color intensity with automatic scaling off">> z_min = -140.0F;
        Annotated<float, Doc<"Maximum color intensity with automatic scaling off">> z_max = 10.0F;
        Annotated<std::string, Doc<"Plot title">> plot_title = "Waterfall";
        Annotated<std::string, Doc<"Horizontal axis label">> x_label = "Frequency";
        Annotated<std::string, Doc<"Vertical axis label">> y_label = "Time";
        Annotated<std::string, Doc<"Series labels in input order, separated by commas">> series_labels = "Waterfall";
        Annotated<float, Doc<"Horizontal axis minimum with automatic scaling off">> x_min = 0.0F;
        Annotated<float, Doc<"Horizontal axis maximum with automatic scaling off">> x_max = 0.0F;
        Annotated<float, Doc<"Vertical axis minimum with automatic scaling off">> y_min = 0.0F;
        Annotated<float, Doc<"Vertical axis maximum with automatic scaling off">> y_max = 0.0F;
        Annotated<std::string, Doc<"Reserved topic setting">> topic = "";

#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
        GR_MAKE_REFLECTABLE(Settings, transport, incremental_rows, binary_snapshot, endpoint, update_ms, fft_size, num_averages, time_span, window, sample_rate, center_freq, output_in_db, autoscale, z_min, z_max, plot_title, x_label, y_label, series_labels, x_min, x_max, y_min, y_max, topic);
#else
        GR_MAKE_REFLECTABLE(Settings, transport, binary_snapshot, endpoint, update_ms, fft_size, num_averages, time_span, window, sample_rate, center_freq, output_in_db, autoscale, z_min, z_max, plot_title, x_label, y_label, series_labels, x_min, x_max, y_min, y_max, topic);
#endif
    } settings;

    GR_MAKE_REFLECTABLE(StudioWaterfallSink, in, settings);

    using Block<StudioWaterfallSink<T>>::Block;

    [[nodiscard]] std::optional<gr::Refused> checkSettings(const Settings& s) const {
#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
        if (s.incremental_rows) {
            using Window = detail::WaterfallWindow<T>;
            if (s.binary_snapshot || !detail::isWebSocketTransport(s.transport.value) ||
                !std::isfinite(s.sample_rate.value) || s.sample_rate <= 0.F || !std::isfinite(s.center_freq.value) ||
                !std::isfinite(s.time_span.value) || s.time_span <= 0.F || !s.fft_size.value ||
                !s.num_averages.value || s.num_averages.value > UINT32_MAX ||
                !Window::fitsRows(s.fft_size, s.time_span, s.sample_rate)) {
                return gr::Refused("Incremental waterfall requires WebSocket, positive rate, FFT, averages and span, finite axes and a bounded history.");
            }
        }
#endif
        if (s.binary_snapshot && detail::isWebSocketTransport(s.transport.value) &&
            !detail::WaterfallWindow<T>::fitsBinarySettings(s.fft_size, s.time_span, s.sample_rate)) {
            return gr::Refused(detail::WaterfallWindow<T>::binarySizeError);
        }
        return std::nullopt;
    }

    void start() {
        if (checkSettings(settings)) {
            throw gr::exception(detail::WaterfallWindow<T>::binarySizeError);
        }
        _window.configure(
            static_cast<std::size_t>(settings.fft_size),
            static_cast<std::size_t>(settings.num_averages),
            settings.time_span,
            settings.sample_rate,
            settings.window.value,
            settings.output_in_db,
            settings.center_freq);
        _window.configureColorScale(settings.autoscale, settings.z_min, settings.z_max);
        syncInputPortConstraints();
        startTransport();
    }

    void stop() {
        _http.stop();
        _websocket.stop();
    }

    void applySettings(Settings& s, const Settings& old) {
        // processBulk() splits the input into frames of fft_size samples; a frame holds one sample at least
        if (s.fft_size == 0U) {
            s.fft_size = 1U;
        }

        bool restart = s.transport.changed() || s.endpoint.changed();
#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
        restart = restart || s.incremental_rows.changed();
#endif
        if (restart && lifecycle::isActive(this->state())) {
            try {
                startTransport();
            } catch (...) {
                s.transport = old.transport;
                s.endpoint  = old.endpoint;
#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
                s.incremental_rows = old.incremental_rows;
#endif
                try {
                    startTransport();
                } catch (...) {
                }
                throw;
            }
        }

        if (s.fft_size.changed() || s.num_averages.changed() || s.time_span.changed() || s.window.changed() || s.sample_rate.changed() || s.center_freq.changed() || s.output_in_db.changed()) {
            _window.configure(
                static_cast<std::size_t>(s.fft_size),
                static_cast<std::size_t>(s.num_averages),
                s.time_span,
                s.sample_rate,
                s.window.value,
                s.output_in_db,
                s.center_freq);
            syncInputPortConstraints();
        }
        _window.configureColorScale(s.autoscale, s.z_min, s.z_max);
    }

    void processSamples(std::span<const T> input) {
        if (input.size() < static_cast<std::size_t>(settings.fft_size)) {
            return;
        }

        try {
            _window.processFrame(input.first(static_cast<std::size_t>(settings.fft_size)));
            publishWebSocketFrame();
        } catch (const std::exception& error) {
            if (detail::isWebSocketTransport(settings.transport.value)) {
                std::fprintf(stderr, "StudioWaterfallSink websocket processSamples failed: %s\n", error.what());
                std::fflush(stderr);
                return;
            }
            throw;
        } catch (...) {
            if (detail::isWebSocketTransport(settings.transport.value)) {
                std::fprintf(stderr, "StudioWaterfallSink websocket processSamples failed: unknown exception\n");
                std::fflush(stderr);
                return;
            }
            throw;
        }
    }

    [[nodiscard]] work::Status processBulk(InputSpanLike auto& input) noexcept {
        if (!input.empty()) {
            const std::size_t available = input.size();
            const std::size_t frameSize  = static_cast<std::size_t>(settings.fft_size);
            const std::size_t frames     = available / frameSize;

            try {
                for (std::size_t frame = 0UZ; frame < frames; ++frame) {
                    const std::size_t offset = frame * frameSize;
                    _window.processFrame(std::span<const T>(input.data() + offset, frameSize));
                    publishWebSocketFrame();
                }

                std::ignore = input.consume(available);
            } catch (const std::exception& error) {
                if (detail::isWebSocketTransport(settings.transport.value)) {
                    std::fprintf(stderr, "StudioWaterfallSink websocket processBulk failed: %s\n", error.what());
                    std::fflush(stderr);
                    return work::Status::OK;
                }
                throw;
            } catch (...) {
                if (detail::isWebSocketTransport(settings.transport.value)) {
                    std::fprintf(stderr, "StudioWaterfallSink websocket processBulk failed: unknown exception\n");
                    std::fflush(stderr);
                    return work::Status::OK;
                }
                throw;
            }
        }

        return work::Status::OK;
    }

    [[nodiscard]] std::string snapshotJson() const { return _window.snapshotJson(); }

private:
    void startTransport() {
        _http.stop();
        _websocket.stop();
        _lastWebSocketPublishAt = std::chrono::steady_clock::time_point{};

        if (detail::isWebSocketTransport(settings.transport.value)) {
            const auto parsed = detail::parseHttpEndpoint(settings.endpoint.value);
#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
            if (settings.incremental_rows) {
                _readers.factory = [this] {
                    return [this, cursor = typename detail::WaterfallWindow<T>::Cursor{}](std::string& out) mutable {
                        _window.readRows(cursor, out);
                    };
                };
                if (!_websocket.start(parsed.host, parsed.port, parsed.path, &_readers)) {
                    throw gr::exception("Could not start incremental waterfall");
                }
                return;
            }
#endif
            if (!_websocket.start(parsed.host, parsed.port, parsed.path)) {
                std::ostringstream message;
                message << "StudioWaterfallSink failed to start websocket transport endpoint at ";
                message << settings.endpoint.value << " (parsed host=" << parsed.host << ", port=" << parsed.port << ", path=" << parsed.path << ")";
                const auto reason = _websocket.lastErrorMessage();
                if (!reason.empty()) {
                    message << ": " << reason;
                }
                std::fprintf(stderr, "%s\n", message.str().c_str());
                throw gr::exception(message.str());
            }
            return;
        }

        if (!detail::isHttpTransport(settings.transport.value)) {
            throw gr::exception("StudioWaterfallSink currently supports only http_snapshot, http_poll, and websocket transports.");
        }

        const auto parsed = detail::parseHttpEndpoint(settings.endpoint.value);
        if (!_http.start(parsed, [this]() { return _window.snapshotJson(); })) {
            throw gr::exception("StudioWaterfallSink failed to start HTTP transport endpoint.");
        }
    }

    detail::WaterfallWindow<T> _window{};
    detail::SnapshotHttpService _http{};
#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
    websocket_transport::SnapshotWebSocketService::Readers _readers{};
#endif
    websocket_transport::SnapshotWebSocketService _websocket{};
    std::chrono::steady_clock::time_point _lastWebSocketPublishAt{};

    void syncInputPortConstraints() {
        const auto chunkSize = std::max<std::size_t>(1UZ, static_cast<std::size_t>(settings.fft_size));
        in.min_samples = chunkSize;
        in.max_samples = chunkSize;
    }

    void publishWebSocketFrame() {
        if (!_websocket.isRunning()) {
            return;
        }

        const auto now = std::chrono::steady_clock::now();
        const auto interval = std::chrono::milliseconds(std::max<std::uint32_t>(1U, settings.update_ms));
        if (_lastWebSocketPublishAt != std::chrono::steady_clock::time_point{} &&
            now - _lastWebSocketPublishAt < interval) {
            return;
        }
        _lastWebSocketPublishAt = now;

#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
        if (settings.incremental_rows) {
            _websocket.notifyReaders(_readers);
            return;
        }
#endif
        if (settings.binary_snapshot) {
            _websocket.publishBinary(_window.serialize(_window.capture(), true));
        } else {
            _websocket.publishText(_window.snapshotJson());
        }
    }
};

} // namespace gr::studio
