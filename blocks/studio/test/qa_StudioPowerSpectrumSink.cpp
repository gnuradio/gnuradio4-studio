// SPDX-License-Identifier: MIT

#include <cassert>
#include <array>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <complex>
#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <thread>

#include <gnuradio-4.0/BlockRegistry.hpp>
#include <gnuradio-4.0/PluginLoader.hpp>
#include <gnuradio-4.0/Tag.hpp>
#include <gnuradio-4.0/studio/StudioPowerSpectrumSink.hpp>

#if !defined(_WIN32)
#include <arpa/inet.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace {

gr::property_map spectrumSettings() {
    return gr::property_map{
        {"fft_size", gr::Size_t{4U}},
        {"num_averages", gr::Size_t{2U}},
        {"window", std::string("rectangular")},
        {"sample_rate", 8.0F},
        {"center_freq", 100.0F},
        {"update_ms", std::uint32_t{125U}},
        {"output_in_db", false},
        {"persistence", true},
        {"phosphor_intensity", 1.25F},
        {"phosphor_decay_ms", 750.0F},
        {"autoscale", false},
        {"y_min", -1.5F},
        {"y_max", 1.5F},
    };
}

template<typename TBlock>
void setUp(TBlock& block) {
    block.init(block.progress);
}

void testPowerSpectrumRegistered() {
    const auto keys = gr::globalPluginLoader().availableBlocks();
    const bool foundPowerSpectrum = std::ranges::any_of(keys, [](const std::string& key) {
        return key.find("StudioPowerSpectrumSink") != std::string::npos;
    });
    assert(foundPowerSpectrum);
}

void testDefaultTransportAndCadence() {
    gr::studio::StudioPowerSpectrumSink<float> block{};
    assert(block.settings.transport.value == gr::studio::detail::PowerSpectrumTransport::websocket);
    assert(block.settings.update_ms == 50U);
}

#if !defined(_WIN32)
void testWebSocketStopUnblocksIncompleteHandshake() {
    const auto endpoint = gr::studio::detail::parseHttpEndpoint("ws://127.0.0.1:0/stream");
    gr::studio::websocket_transport::SnapshotWebSocketService service{};
    assert(service.start(endpoint.host, endpoint.port, endpoint.path));
    const auto port = service.boundPort();
    assert(port != 0U);

    const int clientFd = ::socket(AF_INET, SOCK_STREAM, 0);
    assert(clientFd >= 0);

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    const int inetResult = ::inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);
    assert(inetResult == 1);
    const int connectResult = ::connect(clientFd, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr));
    assert(connectResult == 0);

    std::atomic_bool stopReturned = false;
    std::thread stopper([&]() {
      service.stop();
      stopReturned.store(true);
    });

    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    assert(stopReturned.load());

    stopper.join();
    ::close(clientFd);
}
#endif

void testRfCoordinates() {
    gr::studio::detail::PowerSpectrumWindow<std::complex<float>> window;
    window.configure(4, 1, 8, 2800000001.0, 50, gr::algorithm::window::Type::rectangular, false, false, 1, 100, true, -100, 0);
    assert(window.snapshotJson().find("[2799999997,0],[2799999999,0],[2800000001,0],[2800000003,0]") != std::string::npos);
    const auto bytes = window.snapshotWebSocketBinaryFrame();
    std::string header;
    gr::studio::detail::appendLittleEndian(header, 2800000000.0);
    gr::studio::detail::appendLittleEndian(header, 6.0);
    assert(bytes.substr(12, 16) == header);
}

void testFloatSpectrum() {
    gr::studio::StudioPowerSpectrumSink<float> block(spectrumSettings());
    setUp(block);
    assert(block.in.min_samples == 4UZ);
    assert(block.in.max_samples == 4UZ);

    const std::array<float, 4UZ> impulse{1.0F, 0.0F, 0.0F, 0.0F};
    const std::array<float, 4UZ> zeros{0.0F, 0.0F, 0.0F, 0.0F};
    block.processSamples(std::span<const float>(impulse));
    block.processSamples(std::span<const float>(zeros));

    const std::string json = block.snapshotJson();
    assert(json.find("\"payload_format\":\"dataset-xy-json-v1\"") != std::string::npos);
    assert(json.find("\"points\":2") != std::string::npos);
    assert(json.find("\"sample_rate\":8") != std::string::npos);
    assert(json.find("\"center_freq\":100") != std::string::npos);
    assert(json.find("\"update_ms\":125") != std::string::npos);
    assert(json.find("\"persistence\":true") != std::string::npos);
    assert(json.find("\"phosphor_intensity\":1.25") != std::string::npos);
    assert(json.find("\"phosphor_decay_ms\":750") != std::string::npos);
    assert(json.find("\"autoscale\":false") != std::string::npos);
    assert(json.find("\"x_min\"") == std::string::npos);
    assert(json.find("\"x_max\"") == std::string::npos);
    assert(json.find("\"y_min\":-1.5") != std::string::npos);
    assert(json.find("\"y_max\":1.5") != std::string::npos);
    // Upstream amplitude calibration uses 1/N at DC; only mirrored real bins use 2/N.
    assert(json.find("[100,0.0625]") != std::string::npos);
    assert(json.find("[102,0.25]") != std::string::npos);
}

void testPowerSpectrumComputationIsThrottledByUpdateMs() {
    gr::studio::StudioPowerSpectrumSink<float> block(spectrumSettings());
    setUp(block);

    const std::array<float, 4UZ> impulse{1.0F, 0.0F, 0.0F, 0.0F};
    const std::array<float, 4UZ> zeros{0.0F, 0.0F, 0.0F, 0.0F};
    block.processSamples(std::span<const float>(impulse));
    block.processSamples(std::span<const float>(zeros));

    std::string json = block.snapshotJson();
    assert(json.find("[100,0.0625]") != std::string::npos);

    std::this_thread::sleep_for(std::chrono::milliseconds(150));
    const std::array<float, 8UZ> consecutiveFrames{
        1.0F,
        0.0F,
        0.0F,
        0.0F,
        0.0F,
        0.0F,
        0.0F,
        0.0F,
    };
    block.processSamples(std::span<const float>(consecutiveFrames));

    json = block.snapshotJson();
    assert(json.find("[100,0.03125]") != std::string::npos);
}

void testDbFloorIsFinite() {
    gr::studio::StudioPowerSpectrumSink<float> block(spectrumSettings());
    setUp(block);
    const auto changed = block.set(gr::property_map{{"output_in_db", true}});
    assert(changed.has_value() && changed->empty());

    const std::array<float, 4UZ> zeros{0.0F, 0.0F, 0.0F, 0.0F};
    block.processSamples(std::span<const float>(zeros));

    const std::string json = block.snapshotJson();
    assert(json.find("-3.40282e+38") == std::string::npos);
    assert(json.find("-160") != std::string::npos);
}

void testComplexSpectrum() {
    using Complex = std::complex<float>;

    gr::studio::StudioPowerSpectrumSink<Complex> block(spectrumSettings());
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
    assert(json.find("\"payload_format\":\"dataset-xy-json-v1\"") != std::string::npos);
    assert(json.find("\"points\":4") != std::string::npos);
    assert(json.find("[96,0.0625]") != std::string::npos);
    assert(json.find("[102,0.0625]") != std::string::npos);
}

} // namespace

int main() {
    testPowerSpectrumRegistered();
    testDefaultTransportAndCadence();
#if !defined(_WIN32)
    testWebSocketStopUnblocksIncompleteHandshake();
#endif
    testRfCoordinates();
    testFloatSpectrum();
    testPowerSpectrumComputationIsThrottledByUpdateMs();
    testDbFloorIsFinite();
    testComplexSpectrum();
    return 0;
}
