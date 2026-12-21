#pragma once

#include "SpectrumServer.hpp"
#include <gnuradio-4.0/Block.hpp>
#include <string>

namespace gr::qualification {
template<typename T>
struct SpectrumSink;

GR_REGISTER_BLOCK("gr::qualification::SpectrumSink", gr::qualification::SpectrumSink, ([T]), [ float ])

template<typename T>
struct SpectrumSink : Block<SpectrumSink<T>> {
    PortIn<T> in;
    struct Settings {
        Annotated<std::string, Doc<"http_poll or websocket">, Visible> transport = "websocket";
        Annotated<std::string, Doc<"Control Plane managed loopback URL">, Visible> endpoint = "";
        Annotated<float, Doc<"Phosphor intensity multiplier">, Visible> trail_strength = 1.8f;
        Annotated<float, Doc<"Phosphor decay in milliseconds">, Visible> trail_lifetime_ms = 640.0f;

        GR_MAKE_REFLECTABLE(Settings, transport, endpoint, trail_strength, trail_lifetime_ms);
    } settings;

    GR_MAKE_REFLECTABLE(SpectrumSink, in, settings);
    using Block<SpectrumSink<T>>::Block;

    void start() { server.start(settings.endpoint.value, settings.transport.value); }
    void stop() { server.stop(); }

    [[nodiscard]] work::Status processBulk(InputSpanLike auto& input) noexcept {
        std::ignore = input.consume(input.size());
        return work::Status::OK;
    }

private:
    SpectrumServer server;
};
} // namespace gr::qualification
