#include "Histogram.hpp"
#include <fstream>
#include <iterator>
#include <string>

int main(int argc, char** argv) {
    if (argc != 2) return 1;
    for (unsigned count : {4096u, 8192u}) {
        gr::density::Histogram histogram;
        for (unsigned sample = 0; sample < count; ++sample) histogram.push(gr::density::qpsk(sample));
        const auto frame = histogram.packet();
        std::ifstream stream(std::string(argv[1]) + "/" + std::to_string(count) + ".bin", std::ios::binary);
        if (!stream || !std::ranges::equal(frame, std::ranges::subrange(std::istreambuf_iterator<char>(stream),
            std::istreambuf_iterator<char>()), {}, {}, [](char byte) { return static_cast<std::uint8_t>(byte); })) return 1;
    }
}
