// SPDX-License-Identifier: MIT

#pragma once

// The pull side every studio sink shares: parsing the block's endpoint parameter and serving the
// latest JSON snapshot over HTTP. Natively that is a cpp-httplib server; the Emscripten build hands
// snapshots to the in-process registry in StudioWasmTransport.hpp instead.

#if defined(__EMSCRIPTEN__)
#include <gnuradio-4.0/studio/StudioWasmTransport.hpp>
#else
#include <httplib.h>
#endif

#include <gnuradio-4.0/studio/StudioEndpoint.hpp>

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <thread>
#include <utility>

namespace gr::studio::detail {

inline std::string escapeJson(std::string_view text) {
    std::string out;
    out.reserve(text.size() + 8U);
    for (const char c : text) {
        switch (c) {
        case '\"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (static_cast<unsigned char>(c) < 0x20U) {
                // JSON forbids raw control characters inside strings
                constexpr std::string_view hex = "0123456789abcdef";
                out += "\\u00";
                out += hex[static_cast<unsigned char>(c) >> 4U];
                out += hex[static_cast<unsigned char>(c) & 0x0FU];
            } else {
                out += c;
            }
            break;
        }
    }
    return out;
}

// for sinks whose transport parameter is a plain string
inline bool isHttpTransport(const std::string& transport) {
    return transport == "http_snapshot" || transport == "http_poll";
}

using ParsedHttpEndpoint = ParsedEndpoint;

inline ParsedHttpEndpoint parseHttpEndpoint(const std::string& endpoint) { return parseEndpoint(endpoint, "/snapshot", 8080U); }

#if defined(__EMSCRIPTEN__)
using SnapshotHttpService = wasm_bridge::InProcessSnapshotHttpService;
#else

class SnapshotHttpService {
public:
    using JsonProvider = std::function<std::string()>;

    ~SnapshotHttpService() { stop(); }

    [[nodiscard]] bool start(const ParsedHttpEndpoint& endpoint, JsonProvider provider) {
        stop();

        _provider = std::move(provider);

        _server = std::make_unique<httplib::Server>();
        _server->Get(endpoint.path, [this](const httplib::Request&, httplib::Response& res) {
            res.set_header("Cache-Control", "no-store");
            res.set_content(_provider ? _provider() : std::string("{}"), "application/json");
        });

        // bind_to_port() returns bool, not the bound port
        if (!_server->bind_to_port(endpoint.host, static_cast<int>(endpoint.port))) {
            _server.reset();
            return false;
        }

        _serverThread = std::thread([this]() {
            if (_server) {
                _server->listen_after_bind();
            }
        });
        // httplib's stop() does nothing until the server is listening, so a stop() that came first would
        // leave the thread listening and stop()'s join waiting for it forever
        _server->wait_until_ready();
        return true;
    }

    void stop() {
        if (_server) {
            _server->stop();
        }
        if (_serverThread.joinable()) {
            _serverThread.join();
        }
        _server.reset();
    }

private:
    JsonProvider                     _provider;
    std::unique_ptr<httplib::Server> _server;
    std::thread                      _serverThread;
};
#endif // defined(__EMSCRIPTEN__)

} // namespace gr::studio::detail
