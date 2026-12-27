#include <array>
#include <cmath>

namespace {
constexpr double max_safe = 9007199254740991.0;

bool tokens(double value, double limit) noexcept {
    return value >= 0 && value <= limit && value == std::floor(value);
}

// Float64 fields in the order used by src/chat/sessionUsage.ts.
struct Request {
    double input, output, cached, reasoning, flags;
};
struct Totals {
    double input, output, cached, reasoning, last_input, last_cached;
    double requests, reported, known, partial;
};
static_assert(sizeof(Request) == 5 * sizeof(double));
static_assert(sizeof(Totals) == 10 * sizeof(double));
}

extern "C" {
std::array<Request, 1024> INPUT{};
Totals OUTPUT{};

unsigned capacity() noexcept { return INPUT.size(); }

// A turn, even a single generation, can span multiple blocks.
bool run(unsigned count, unsigned reset) noexcept {
    if (!count || count > capacity() || reset > 1) return false;
    Totals sum = reset ? Totals{} : OUTPUT;
    for (unsigned i = 0; i < count; ++i) {
        const auto& r = INPUT[i];
        if (!tokens(r.flags, 3)) return false;
        const auto flags = static_cast<unsigned>(r.flags);
        if (flags & 2) {
            sum.last_input = -1; // No valid request yet in this turn.
            sum.last_cached = 0;
        }
        if (flags & 1) {
            sum.partial = 1;
            sum.last_cached = -1;
        }
        // Reject the whole request if either sum would exceed JS safe integers.
        if (!tokens(r.input, max_safe - sum.input) || !tokens(r.output, max_safe - sum.output)) {
            sum.partial = 1;
            sum.last_cached = -1;
            continue;
        }
        sum.input += r.input;
        sum.output += r.output;
        sum.last_input = (sum.last_input < 0 ? 0 : sum.last_input) + r.input;
        ++sum.requests;
        if (tokens(r.cached, r.input)) {
            sum.cached += r.cached;
            if (sum.last_cached >= 0) sum.last_cached += r.cached;
            ++sum.reported;
        } else {
            sum.last_cached = -1;
        }
        if (tokens(r.reasoning, r.output)) {
            sum.reasoning += r.reasoning;
            ++sum.known;
        }
    }
    OUTPUT = sum;
    return true;
}
}
