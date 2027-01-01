// SPDX-License-Identifier: MIT

#include <array>
#include <cassert>
#include <complex>
#include <cstddef>
#include <limits>
#include <span>
#include <string>
#include <string_view>

#include <gnuradio-4.0/Tag.hpp>
#include <gnuradio-4.0/studio/StudioWaterfallSink.hpp>

namespace {

gr::property_map waterfallSettings(float timeSpanSeconds = 1.0F) {
    return gr::property_map{
        {"fft_size", gr::Size_t{4U}},
        {"num_averages", gr::Size_t{2U}},
        {"time_span", timeSpanSeconds},
        {"window", std::string("rectangular")},
        {"sample_rate", 8.0F},
        {"output_in_db", false},
        {"autoscale", true},
        {"z_min", -10.0F},
        {"z_max", 10.0F},
    };
}

template<typename TBlock>
void setUp(TBlock& block) {
    block.init(block.progress);
}

void testDefaultTransportAndCadence() {
    gr::studio::StudioWaterfallSink<float> block{};
    assert(block.settings.transport.value == gr::studio::detail::WaterfallTransport::websocket);
    assert(block.settings.update_ms == 50U);
}

void testCenterFrequency() {
    gr::studio::StudioWaterfallSink<std::complex<float>> block(waterfallSettings());
    setUp(block);
    const auto changed = block.set(gr::property_map{{"center_freq", 100.0F}});
    assert(changed.has_value() && changed->empty());
    assert(block.snapshotJson().find("\"frequencies\":[96,98,100,102]") != std::string::npos);
    const auto retuned = block.set(gr::property_map{{"center_freq", 2800000001.0}});
    assert(retuned.has_value() && retuned->empty());
    assert(block.snapshotJson().find("[2799999997,2799999999,2800000001,2800000003]") != std::string::npos);
}

void testFloatWaterfall() {
    gr::studio::StudioWaterfallSink<float> block(waterfallSettings(1.0F));
    setUp(block);
    assert(block.in.min_samples == 4UZ);
    assert(block.in.max_samples == 4UZ);

    const std::array<float, 4UZ> impulse{1.0F, 0.0F, 0.0F, 0.0F};
    const std::array<float, 4UZ> zeros{0.0F, 0.0F, 0.0F, 0.0F};
    block.processSamples(std::span<const float>(impulse));
    block.processSamples(std::span<const float>(zeros));

    const std::string json = block.snapshotJson();
    assert(json.find("\"payload_format\":\"waterfall-spectrum-json-v1\"") != std::string::npos);
    assert(json.find("\"layout\":\"waterfall_matrix\"") != std::string::npos);
    assert(json.find("\"rows\":2") != std::string::npos);
    assert(json.find("\"columns\":2") != std::string::npos);
    assert(json.find("\"time_span\":1") != std::string::npos);
    assert(json.find("\"sample_rate\":8") != std::string::npos);
    assert(json.find("\"frequencies\":[0,2]") != std::string::npos);
    assert(json.find("\"sample_type\":\"float32\"") != std::string::npos);
    assert(json.find("\"color_map\":\"turbo\"") != std::string::npos);
}

void testManualColorScaleWaterfall() {
    gr::studio::StudioWaterfallSink<float> block(waterfallSettings());
    setUp(block);
    const auto changed = block.set(gr::property_map{
        {"autoscale", false},
        {"z_min", -20.0F},
        {"z_max", 10.0F},
    });
    assert(changed.has_value() && changed->empty());

    const std::array<float, 4UZ> impulse{1.0F, 0.0F, 0.0F, 0.0F};
    block.processSamples(std::span<const float>(impulse));

    const std::string json = block.snapshotJson();
    assert(json.find("\"autoscale\":false") != std::string::npos);
    assert(json.find("\"z_min\":-20") != std::string::npos);
    assert(json.find("\"z_max\":10") != std::string::npos);
    assert(json.find("\"min_value\":-20") != std::string::npos);
    assert(json.find("\"max_value\":10") != std::string::npos);
    assert(json.find("\"data\":[[-20,-20],[0.0625,0.25]]") != std::string::npos);
}

void testEmptyAndClampedWaterfall() {
    gr::studio::StudioWaterfallSink<float> block(gr::property_map{
        {"fft_size", gr::Size_t{0U}},
        {"num_averages", gr::Size_t{0U}},
        {"time_span", 0.0F},
        {"sample_rate", 0.0F},
    });
    setUp(block);

    assert(block.in.min_samples == 1UZ);
    assert(block.in.max_samples == 1UZ);
    assert(static_cast<std::size_t>(block.settings.fft_size) == 1UZ);

    const std::string json = block.snapshotJson();
    assert(json.find("\"rows\":1") != std::string::npos);
    assert(json.find("\"columns\":1") != std::string::npos);
    assert(json.find("\"sample_type\":\"float32\"") != std::string::npos);
    assert(json.find("\"time_span\":1") != std::string::npos);
    assert(json.find("\"sample_rate\":1") != std::string::npos);
    assert(json.find("\"min_value\":-140") != std::string::npos);
    assert(json.find("\"max_value\":10") != std::string::npos);
    assert(json.find("\"color_map\":\"turbo\"") != std::string::npos);
}

void testInvalidManualRangeFallsBackSafely() {
    gr::studio::StudioWaterfallSink<float> block(gr::property_map{
        {"autoscale", false},
        {"z_min", 10.0F},
        {"z_max", 5.0F},
    });
    setUp(block);

    const std::string json = block.snapshotJson();
    assert(json.find("\"autoscale\":false") != std::string::npos);
    assert(json.find("\"z_min\":10") != std::string::npos);
    assert(json.find("\"z_max\":5") != std::string::npos);
    assert(json.find("\"min_value\":0") != std::string::npos);
    assert(json.find("\"max_value\":1") != std::string::npos);
}

void testBlankRowsUseFloorValue() {
    gr::studio::StudioWaterfallSink<float> block(gr::property_map{
        {"fft_size", gr::Size_t{4U}},
        {"num_averages", gr::Size_t{1U}},
        {"time_span", 1.0F},
        {"sample_rate", 8.0F},
        {"autoscale", false},
        {"z_min", -20.0F},
        {"z_max", 10.0F},
    });
    setUp(block);

    const std::string json = block.snapshotJson();
    assert(json.find("\"rows\":2") != std::string::npos);
    assert(json.find("\"columns\":2") != std::string::npos);
    assert(json.find("\"data\":[[-20,-20],[-20,-20]]") != std::string::npos);
    assert(json.find("\"min_value\":-20") != std::string::npos);
    assert(json.find("\"max_value\":10") != std::string::npos);
}

void testComplexWaterfall() {
    using Complex = std::complex<float>;

    gr::studio::StudioWaterfallSink<Complex> block(waterfallSettings(1.0F));
    setUp(block);
    assert(block.in.min_samples == 4UZ);
    assert(block.in.max_samples == 4UZ);

    const std::array<Complex, 4UZ> impulse{
        Complex{1.0F, 0.0F},
        Complex{0.0F, 0.0F},
        Complex{0.0F, 0.0F},
        Complex{0.0F, 0.0F},
    };
    block.processSamples(std::span<const Complex>(impulse));

    const std::string json = block.snapshotJson();
    assert(json.find("\"payload_format\":\"waterfall-spectrum-json-v1\"") != std::string::npos);
    assert(json.find("\"rows\":2") != std::string::npos);
    assert(json.find("\"columns\":4") != std::string::npos);
    assert(json.find("\"time_span\":1") != std::string::npos);
    assert(json.find("\"frequencies\":[-4,-2,0,2]") != std::string::npos);
    assert(json.find("\"sample_type\":\"complex64\"") != std::string::npos);
}

void testBinarySnapshot() {
    gr::studio::detail::WaterfallWindow<float> window;
    window.configure(4, 1, 1, 8, gr::algorithm::window::Type::rectangular, false, 2800000001.0);
    window.processFrame(std::array{1.F, 0.F, 0.F, 0.F});
    window.configureColorScale(false, -30, 10);
    const auto frame = window.capture();
    assert(window.serialize(frame, false).contains("\"valid_rows\":1"));
    std::string expected("GFW4");
    using gr::studio::detail::appendLittleEndian;
    appendLittleEndian(expected, std::uint16_t{1});
    appendLittleEndian(expected, std::uint16_t{0});
    for (auto n : {2U, 2U, 1U, 4U}) appendLittleEndian(expected, n);
    appendLittleEndian(expected, 8.0);
    appendLittleEndian(expected, 2800000001.0);
    for (float v : {-30.F, 10.F, 0.F, 0.F, 0.0625F, 0.25F}) appendLittleEndian(expected, v);
    assert(window.serialize(frame, true) == expected);
}

template<typename T>
void testWaterfallRows() {
    using Window = gr::studio::detail::WaterfallWindow<T>;
    using gr::studio::detail::appendLittleEndian;
    Window w;
    typename Window::Cursor fast, slow;
    w.configure(4, 2, 1, 8, gr::algorithm::window::Type::rectangular, true, 2800000001.0);
    w.configureColorScale(true, 0, 1);
    std::string batch;
    w.readRows(fast, batch);
    assert(batch.empty());
    for (int i = 1; i <= 9; ++i) {
        w.processFrame(std::array<T, 4>{static_cast<T>(static_cast<float>(i)), T{}, T{}, T{}});
        w.readRows(fast, batch);
        const auto full = w.serialize(w.capture(), true);
        const auto rowSize = (full.size() - 48) / 2;
        assert(batch.starts_with("GFW5"));
        assert(batch.size() == 80 + rowSize && batch.ends_with(full.substr(full.size() - rowSize)));
        assert(batch.substr(20, 28) == full.substr(20, 28)); // axis, sample rate and autoscale
        assert(fast.end == static_cast<std::uint64_t>(i) && bool(batch[6] & 4) == (i == 1));
        if (i == 1) {
            std::string initial;
            w.readRows(slow, initial);
            assert(initial == batch);
        }
        w.readRows(fast, batch);
        assert(batch.empty());
    }
    w.readRows(slow, batch);
    assert((batch[6] & 4) && batch.substr(80) == w.serialize(w.capture(), true).substr(48));
    std::string gap;
    appendLittleEndian(gap, std::uint64_t{6});
    assert(batch.substr(64, 8) == gap);
    w.configure(4, 1, 2, 8, gr::algorithm::window::Type::rectangular, false, 0.);
    w.processFrame(std::array<T, 4>{});
    w.readRows(fast, batch);
    assert((batch[6] & 4) && fast.epoch != slow.epoch && fast.end == 1 && batch[64] == 0);
    assert(!Window::fitsRows(4, 1.F, 1.e7F));
    assert(!Window::fitsRows(1024, 64.F, 1.e7F));
}

void testBinarySnapshotBudget() {
    using ComplexWindow = gr::studio::detail::WaterfallWindow<std::complex<float>>;
    ComplexWindow window;
    window.configure(1024, 8, 5.F, 838656.F, gr::algorithm::window::Type::rectangular, true);
    assert(window.serialize(window.capture(), true).size() == 48UZ + 4095UZ * 1024 * sizeof(float));
    // The float32 product rounds 4193280.09375 to exactly 4095 FFT frames.
    assert(ComplexWindow::fitsBinarySettings(1024, 381207.28125F, 11.F));

    using ComplexSink = gr::studio::StudioWaterfallSink<std::complex<float>>;
    const gr::property_map tooLarge{{"sample_rate", 838657.F}, {"binary_snapshot", true}};
    try {
        ComplexSink invalid(tooLarge);
        setUp(invalid);
        assert(false);
    } catch (const gr::settings::RefusedSettings& error) {
        assert(std::string_view(error.what()).contains("16 MiB"));
        assert(std::string_view(error.what()).contains("time_span"));
    }

    ComplexSink block(gr::property_map{{"sample_rate", 838656.F}, {"binary_snapshot", true}});
    setUp(block);
    assert(block.settings.binary_snapshot);
    assert(!block.set("sample_rate", 838657.F));
    assert(block.settings.sample_rate == 838656.F);
    assert(!block.set("time_span", std::numeric_limits<float>::max()));
    assert(!block.set("fft_size", std::numeric_limits<gr::Size_t>::max()));
    assert(block.set(gr::property_map{{"time_span", 4.F}, {"sample_rate", 838657.F}}));

    // A JSON configuration can exceed the binary budget. Switching only the
    // encoding must validate the existing dimensions before changing settings.
    ComplexSink json(gr::property_map{{"sample_rate", 838657.F}});
    setUp(json);
    assert(!json.set("binary_snapshot", true));
    assert(!json.settings.binary_snapshot);
    assert(json.snapshotJson().contains("\"rows\":4096"));
    assert(json.set(gr::property_map{{"transport", std::string("http_poll")}, {"binary_snapshot", true}}));
    assert(!json.set("transport", std::string("websocket")));
    assert(json.settings.transport.value == gr::studio::detail::WaterfallTransport::http_poll);

    // Direct startup must fail before the endpoint opens even if setup was bypassed.
    ComplexSink manual;
    manual.settings.sample_rate = 838657.F;
    manual.settings.binary_snapshot = true;
    try {
        manual.start();
        assert(false);
    } catch (const gr::exception& error) {
        assert(std::string_view(error.what()).contains("time_span"));
    }

    gr::studio::StudioWaterfallSink<float> real(tooLarge);
    setUp(real);
    assert(real.settings.binary_snapshot);
    assert(real.set("sample_rate", 1677516.F));
    assert(!real.set("sample_rate", 1677517.F));
}

void testHttpTransportHelpers() {
    const auto parsed = gr::studio::detail::parseHttpEndpoint("http://127.0.0.1:18085/custom/snapshot");
    assert(parsed.host == "127.0.0.1");
    assert(parsed.port == 18085U);
    assert(parsed.path == "/custom/snapshot");
    assert(gr::studio::detail::isHttpTransport("http_poll"));
    assert(gr::studio::detail::isHttpTransport("http_snapshot"));
    assert(gr::studio::detail::isHttpTransport(gr::studio::detail::WaterfallTransport::http_poll));
    assert(!gr::studio::detail::isHttpTransport("sse"));
    assert(gr::studio::detail::isWebSocketTransport(gr::studio::detail::WaterfallTransport::websocket));
}

} // namespace

int main() {
    testDefaultTransportAndCadence();
    testCenterFrequency();
    testBinarySnapshot();
    testBinarySnapshotBudget();
    testWaterfallRows<float>();
    testWaterfallRows<std::complex<float>>();
    testFloatWaterfall();
    testManualColorScaleWaterfall();
    testEmptyAndClampedWaterfall();
    testInvalidManualRangeFallsBackSafely();
    testBlankRowsUseFloorValue();
    testComplexWaterfall();
    testHttpTransportHelpers();
    return 0;
}
