// SPDX-License-Identifier: MIT

#pragma once

// Parsing the endpoint parameter every studio sink carries, whatever transport serves it. Each sink
// supplies its own defaults for an endpoint that leaves out the port or the path.

#include <cstddef>
#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <utility>

namespace gr::studio::detail {

struct ParsedEndpoint {
    std::string   host;
    std::uint16_t port;
    std::string   path;
};

inline ParsedEndpoint parseEndpoint(const std::string& endpoint, std::string_view defaultPath, std::uint16_t defaultPort) {
    std::string remaining = endpoint;
    for (const std::string_view prefix : {"http://", "https://", "ws://", "wss://"}) {
        if (remaining.starts_with(prefix)) {
            remaining.erase(0UZ, prefix.size());
            break;
        }
    }

    // the path runs from the first slash on, so it always starts with one
    const std::size_t slash    = remaining.find('/');
    const std::string hostPort = slash == std::string::npos ? remaining : remaining.substr(0UZ, slash);
    std::string       path     = slash == std::string::npos ? std::string(defaultPath) : remaining.substr(slash);

    std::string   host = "127.0.0.1";
    std::uint16_t port = defaultPort;
    if (!hostPort.empty()) {
        const std::size_t colon = hostPort.rfind(':');
        if (colon == std::string::npos) {
            host = hostPort;
        } else {
            host                       = hostPort.substr(0UZ, colon);
            const std::string portText = hostPort.substr(colon + 1UZ);
            if (!portText.empty()) {
                const int parsed = std::stoi(portText);
                if (parsed >= 0 && parsed <= static_cast<int>(std::numeric_limits<std::uint16_t>::max())) {
                    port = static_cast<std::uint16_t>(parsed);
                }
            }
        }
    }

    if (host.empty()) {
        host = "127.0.0.1";
    }

    return ParsedEndpoint{
        .host = std::move(host),
        .port = port,
        .path = std::move(path),
    };
}

} // namespace gr::studio::detail
