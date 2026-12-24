// SPDX-License-Identifier: MIT
#pragma once

#include <bit>
#include <cstdint>
#include <string>
#include <type_traits>
#include <cstddef>
#include <vector>

namespace gr::studio::detail {

template<typename T>
void appendLittleEndian(std::string& out, T value) {
    static_assert(std::is_integral_v<T> || std::is_floating_point_v<T>);
    if constexpr (std::is_floating_point_v<T>) {
        if constexpr (sizeof(T) == sizeof(std::uint32_t)) {
            appendLittleEndian(out, std::bit_cast<std::uint32_t>(value));
        } else if constexpr (sizeof(T) == sizeof(std::uint64_t)) {
            appendLittleEndian(out, std::bit_cast<std::uint64_t>(value));
        } else {
            static_assert(sizeof(T) == sizeof(std::uint32_t) || sizeof(T) == sizeof(std::uint64_t));
        }
    } else {
        using Unsigned = std::make_unsigned_t<T>;
        const Unsigned raw = static_cast<Unsigned>(value);
        for (std::size_t index = 0UZ; index < sizeof(T); ++index) {
            out.push_back(static_cast<char>((raw >> (8UZ * index)) & static_cast<Unsigned>(0xFFU)));
        }
    }
}

// Apply the RF offset in double precision. At GHz centers even adjacent
// whole-Hz bins can round to the same float.
inline std::vector<double> spectrumAxis(std::size_t bins, std::size_t fftSize, double sampleRate, double center, bool shifted) {
    const double step = sampleRate / static_cast<double>(fftSize);
    const double dc = shifted ? static_cast<double>(bins / 2UZ) : 0.0;
    std::vector<double> frequencies(bins);
    for (std::size_t i = 0; i < bins; ++i) {
        frequencies[i] = center + (static_cast<double>(i) - dc) * step;
    }
    return frequencies;
}

} // namespace gr::studio::detail
