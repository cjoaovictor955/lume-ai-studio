#include <array>
#include <cmath>
#include <cstdint>

namespace {
// Fill complete groups of three bytes except at the very end of the clip.
constexpr unsigned samples = 12 * 1024;
constexpr unsigned header_bytes = 44;
constexpr char alphabet[] =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

std::uint16_t quantize(double value) noexcept {
    // Match DataView.setInt16(Math.round(...)), including NaN and negative ties.
    if (std::isnan(value)) return 0;
    const double clipped = value < -1 ? -1 : value > 1 ? 1 : value;
    return static_cast<std::uint16_t>(static_cast<int>(std::floor(clipped * 32767 + 0.5)));
}
}

extern "C" {
std::array<float, samples> INPUT{};
// The first block starts with the caller's WAV header. Later blocks reuse all bytes.
std::array<std::uint8_t, samples * 2> HEADER{};
std::array<char, samples * 2 / 3 * 4> OUTPUT{};

unsigned capacity() noexcept { return samples; }

bool run(unsigned count, unsigned prefix) noexcept {
    if (prefix != 0 && prefix != header_bytes) return false;
    if (count > samples - prefix / 2) return false;

    unsigned size = prefix;
    for (unsigned i = 0; i < count; ++i) {
        const auto pcm = quantize(INPUT[i]);
        HEADER[size++] = pcm & 0xff;
        HEADER[size++] = pcm >> 8;
    }
    unsigned out = 0;
    for (unsigned i = 0; i < size; i += 3) {
        const unsigned a = HEADER[i];
        const unsigned b = i + 1 < size ? HEADER[i + 1] : 0;
        const unsigned c = i + 2 < size ? HEADER[i + 2] : 0;
        OUTPUT[out++] = alphabet[a >> 2];
        OUTPUT[out++] = alphabet[((a & 3) << 4) | (b >> 4)];
        OUTPUT[out++] = i + 1 < size ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
        OUTPUT[out++] = i + 2 < size ? alphabet[c & 63] : '=';
    }
    return true;
}
}
