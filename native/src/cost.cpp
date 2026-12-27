#include <array>
#include <cmath>

namespace {
// Shared with src/usage/nativeCost.ts. Slot 0 accumulates the whole history,
// slot 1 the last turn and the remaining slots the models in insertion order.
struct Request {
    double slot, flags, input, output, cached, calls;
    double input_price_or_charge, cache_price, output_price, web_price;
};
struct Cost {
    double audio, image, input, cached, output, web, reported, saved;
    double requests, priced, calls, missing, reported_count;
    double unknown_cache, unpriced_tools, byok, unknown_rate;
};
static_assert(sizeof(Request) == 10 * sizeof(double));
static_assert(sizeof(Cost) == 17 * sizeof(double));

enum Kind : unsigned { missing, tokens, audio, image, reported, unknown };
enum Flag : unsigned { recent = 8, partial = 16, tools = 32, byok = 64, partial_media = 128 };
constexpr unsigned kind_mask = 7;

void add(Cost& sum, const Request& r, unsigned flags) noexcept {
    if (flags & partial) ++sum.missing;
    if (flags & tools) sum.unpriced_tools = 1;
    const auto kind = flags & kind_mask;
    if (kind == missing) {
        ++sum.missing;
        return;
    }
    ++sum.requests;
    sum.calls += r.calls;
    if (kind == unknown) {
        sum.unknown_rate = 1;
        return;
    }
    ++sum.priced;
    const double price = r.input_price_or_charge;
    if (kind == tokens) {
        const double hit = r.cached < 0 ? 0 : r.cached;
        if (r.input > 0 && r.cached < 0 && price != r.cache_price) sum.unknown_cache = 1;
        sum.input += (r.input - hit) * price / 1e6;
        sum.cached += hit * r.cache_price / 1e6;
        sum.saved += hit * (price - r.cache_price) / 1e6;
        sum.output += r.output * r.output_price / 1e6;
        sum.web += r.calls * r.web_price;
    } else if (kind == reported) {
        sum.reported += price;
        ++sum.reported_count;
        if (flags & byok) sum.byok = 1;
    } else {
        if (kind == image) sum.image += price;
        else sum.audio += price;
        if (flags & partial_media) ++sum.missing;
    }
}
}

extern "C" {
std::array<Request, 1024> INPUT{};
std::array<Cost, 130> OUTPUT{};
unsigned capacity() noexcept { return INPUT.size(); }

// The caller clears OUTPUT once per conversation. Never subtotal a block:
// reordering floating-point additions changes the displayed cost near a tie.
bool run(unsigned count) noexcept {
    if (!count || count > capacity()) return false;
    for (unsigned i = 0; i < count; ++i) {
        const auto& r = INPUT[i];
        if (!(r.slot >= 0 && r.slot < OUTPUT.size() && r.slot == std::floor(r.slot)) ||
            !(r.flags >= 0 && r.flags <= 255 && r.flags == std::floor(r.flags))) return false;
        const auto slot = static_cast<unsigned>(r.slot);
        const auto flags = static_cast<unsigned>(r.flags);
        if (slot == 1 || (flags & kind_mask) > unknown) return false;
        if (slot == 0) { // Corrupt expense without a model belongs only to the total.
            ++OUTPUT[0].missing;
            continue;
        }
        add(OUTPUT[slot], r, flags);
        add(OUTPUT[0], r, flags);
        if (flags & recent) add(OUTPUT[1], r, flags);
    }
    return true;
}
}
