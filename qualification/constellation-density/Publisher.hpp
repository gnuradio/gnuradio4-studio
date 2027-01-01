#pragma once
#include "Histogram.hpp"
#include <memory>
#include <string>

namespace gr::density {
class Publisher {
    struct Impl;
    std::unique_ptr<Impl> server;

public:
    Publisher();
    ~Publisher();
    void start(const std::string& endpoint);
    void stop();
    void publish(Packet packet);
};
}
