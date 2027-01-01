#pragma once

#include <memory>
#include <string>

namespace gr::qualification {
class SpectrumServer {
    struct Impl;
    std::unique_ptr<Impl> server;

public:
    SpectrumServer();
    ~SpectrumServer();
    void start(const std::string& endpoint, const std::string& transport);
    void stop();
};
}
