// SPDX-License-Identifier: MIT
#include <gnuradio-4.0/studio/StudioWaterfallSink.hpp>
#include <random>

int main() {
    using clock = std::chrono::steady_clock;
    using Sample = std::complex<float>;
    gr::studio::detail::WaterfallWindow<Sample> window;
    window.configure(512, 1, 8, 16384, gr::algorithm::window::Type::blackman_harris, true);
    std::mt19937 rng{42};
    std::normal_distribution<float> noise;
    std::array<Sample, 512> row;
    for (int n = 0; n < 256; ++n) {
        for (auto& x : row) x = {noise(rng), noise(rng)};
        window.processFrame(row);
    }
    std::puts("copy_us,json_us,binary_us,json_bytes,binary_bytes");
    for (int n = -10; n < 100; ++n) {
        const auto start = clock::now();
        const auto frame = window.capture();
        const auto copied = clock::now();
        const auto json = window.serialize(frame, false);
        const auto encoded = clock::now();
        const auto binary = window.serialize(frame, true);
        const auto end = clock::now();
        auto us = [](auto elapsed) { return std::chrono::duration<double, std::micro>(elapsed).count(); };
        if (n >= 0) std::printf("%.2f,%.2f,%.2f,%zu,%zu\n", us(copied-start), us(encoded-copied), us(end-encoded), json.size(), binary.size());
    }
}
