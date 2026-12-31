// SPDX-License-Identifier: MIT

#include <array>
#include <cassert>
#include <complex>
#include <cstddef>
#include <span>
#include <string>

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
    testFloatWaterfall();
    testManualColorScaleWaterfall();
    testEmptyAndClampedWaterfall();
    testInvalidManualRangeFallsBackSafely();
    testBlankRowsUseFloorValue();
    testComplexWaterfall();
    testHttpTransportHelpers();
    return 0;
}
