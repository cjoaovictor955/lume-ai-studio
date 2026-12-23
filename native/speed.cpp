#include <algorithm>
#include <array>
#include <span>

extern "C" {
// One counter per second, including the final capped bin at 3600 s.
std::array<double, 3601> INPUT{};
std::array<double, 2> OUTPUT{};

// Input is copied synchronously from a row of RGBA pixels, four bytes per pixel.
std::array<unsigned char, 65536> RGBA{};
int painted(unsigned bytes) noexcept {
    if (bytes > RGBA.size() || bytes % 4) return -1;
    for (unsigned i=3; i<bytes; i+=4) {
        if (RGBA[i] != 255) return 1;
    }
    return 0;
}

unsigned capacity() noexcept { return INPUT.size(); }

bool run(unsigned count) noexcept {
    if (count == 0 || count > capacity()) return false;
    auto bins = std::span(INPUT).first(count);
    for (double value : bins) {
        if (!(value >= 0)) return false; // Exclude NaN before partitioning.
    }

    const auto middle = bins.begin() + count / 2;
    std::nth_element(bins.begin(), middle, bins.end());
    // Convert each middle sample separately to match the JS rounding order.
    const double upper = *middle / 3.5;
    const double lower = count % 2 ? upper : *std::max_element(bins.begin(), middle) / 3.5;
    OUTPUT[0] = (lower + upper) / 2;
    OUTPUT[1] = *std::max_element(middle, bins.end()) / 3.5;
    return true;
}
}
