#pragma once
#include <array>
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstdint>

namespace gr::density {
constexpr std::size_t side = 64;
using Packet = std::array<std::uint8_t, 16 + side * side * 4>;

// I and Q range from -2 through +2. Row 0 corresponds to low Q.
inline std::size_t cell(float value) {
    return static_cast<std::size_t>((std::clamp(value, -2.f, 1.999f) + 2.f) * 16.f);
}

struct Histogram {
    std::array<std::uint32_t, side * side> cells{};
    std::uint32_t count{};
    std::uint32_t sequence{};
    void clear() { cells.fill(0); count = 0; }
    void push(std::complex<float> sample) {
        if (!std::isfinite(sample.real()) || !std::isfinite(sample.imag())) return;
        ++cells[cell(sample.imag()) * side + cell(sample.real())];
        ++count;
    }
    Packet packet() {
        Packet bytes{};
        const auto put = [&](std::size_t offset, std::uint32_t value, std::size_t size = 4) {
            for (std::size_t i = 0; i < size; ++i) bytes[offset + i] = static_cast<std::uint8_t>(value >> (i * 8));
        };
        put(0, 0x534e4544);
        put(4, 1, 2);
        put(6, side, 2);
        put(8, count);
        put(12, ++sequence);
        for (std::size_t i = 0; i < cells.size(); ++i) put(16 + 4 * i, cells[i]);
        return bytes;
    }
};

inline std::complex<float> qpsk(unsigned phase) {
    return {phase & 1 ? 1.f : -1.f, phase & 2 ? 1.f : -1.f};
}
} // namespace gr::density
