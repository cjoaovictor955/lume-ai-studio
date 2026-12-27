#include <array>
#include <cstdint>

namespace {
// Keep full blocks divisible by three so only the last block needs padding.
constexpr unsigned bytes = 3 * 16384;
constexpr char alphabet[] =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
}

extern "C" {
std::array<std::uint8_t, bytes> INPUT{};
std::array<char, bytes / 3 * 4> OUTPUT{};

unsigned capacity() noexcept { return bytes; }

bool run(unsigned count) noexcept {
    if (count > bytes) return false;
    unsigned in = 0, out = 0;
    while (in + 3 <= count) {
        const unsigned a = INPUT[in++];
        const unsigned b = INPUT[in++];
        const unsigned c = INPUT[in++];
        OUTPUT[out++] = alphabet[a >> 2];
        OUTPUT[out++] = alphabet[((a & 3) << 4) | (b >> 4)];
        OUTPUT[out++] = alphabet[((b & 15) << 2) | (c >> 6)];
        OUTPUT[out++] = alphabet[c & 63];
    }
    if (in < count) {
        const unsigned a = INPUT[in++];
        const unsigned b = in < count ? INPUT[in] : 0;
        OUTPUT[out++] = alphabet[a >> 2];
        OUTPUT[out++] = alphabet[((a & 3) << 4) | (b >> 4)];
        OUTPUT[out++] = in < count ? alphabet[(b & 15) << 2] : '=';
        OUTPUT[out++] = '=';
    }
    return true;
}
}
