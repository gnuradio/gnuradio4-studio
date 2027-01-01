#pragma once

#include "Publisher.hpp"
#include <gnuradio-4.0/Block.hpp>
#include <chrono>

namespace gr::density {
template<typename T> struct DensitySink;
template<typename T> struct QpskSource;
GR_REGISTER_BLOCK("gr::density::DensitySink", gr::density::DensitySink, ([T]), [ std::complex<float> ])
GR_REGISTER_BLOCK("gr::density::QpskSource", gr::density::QpskSource, ([T]), [ std::complex<float> ])

template<typename T>
struct DensitySink : Block<DensitySink<T>> {
    PortIn<T> in;
    struct Settings {
        Annotated<std::string, Doc<"websocket">, Visible> transport = "websocket";
        Annotated<std::string, Doc<"Control Plane managed loopback URL">, Visible> endpoint = "";
        Annotated<std::uint32_t, Doc<"Samples contributing to each histogram">, Visible> integration_samples = 4096;

        GR_MAKE_REFLECTABLE(Settings, transport, endpoint, integration_samples);
    } settings;

    GR_MAKE_REFLECTABLE(DensitySink, in, settings);
    using Block<DensitySink<T>>::Block;

    void start() {
        if (settings.transport.value != "websocket") throw std::invalid_argument("Expected websocket transport");
        histogram = {};
        nextFrame = {};
        publisher.start(settings.endpoint.value);
    }
    void stop() { publisher.stop(); }

    work::Status processBulk(InputSpanLike auto& input) noexcept {
        const auto window = std::clamp(settings.integration_samples.value, 4u, 1048576u);
        if (window != currentWindow) {
            histogram.clear();
            currentWindow = window;
            nextFrame = {};
        }
        for (const auto& sample : input) {
            histogram.push(sample);
            if (histogram.count != currentWindow) continue;
            const auto now = std::chrono::steady_clock::now();
            if (now >= nextFrame) {
                publisher.publish(histogram.packet());
                nextFrame = now + std::chrono::milliseconds(100);
            }
            histogram.clear();
        }
        std::ignore = input.consume(input.size());
        return work::Status::OK;
    }

private:
    Publisher publisher;
    Histogram histogram;
    std::uint32_t currentWindow{};
    std::chrono::steady_clock::time_point nextFrame{};
};

template<typename T>
struct QpskSource : Block<QpskSource<T>> {
    PortOut<T> out;
    GR_MAKE_REFLECTABLE(QpskSource, out);
    using Block<QpskSource<T>>::Block;
    void start() { phase = 0; }
    T processOne() noexcept { return qpsk(phase++); }
private:
    unsigned phase{};
};
} // namespace gr::density
