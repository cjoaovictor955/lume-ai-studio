#![no_std]

mod kernel;

const LIMIT: usize = 1024;
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

// Five Float64 fields per request in src/chat/sessionUsage.ts.
#[unsafe(no_mangle)]
pub static mut INPUT: [[f64; 5]; LIMIT] = [[0.0; 5]; LIMIT];
#[unsafe(no_mangle)]
pub static mut OUTPUT: [f64; 10] = [0.0; 10];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

fn tokens(value: f64, limit: f64) -> bool {
    // At 2^52 the spacing of f64 values reaches one. Adding this offset
    // rounds smaller positive values to integers without a Wasm i64 cast.
    const UNIT_SPACING: f64 = (1u64 << 52) as f64;
    value >= 0.0
        && value <= limit
        && (value >= UNIT_SPACING || (value + UNIT_SPACING) - UNIT_SPACING == value)
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize, reset: usize) -> bool {
    if count == 0 || count > LIMIT || reset > 1 {
        return false;
    }
    // SAFETY: disjoint buffers, no host access during the synchronous call.
    let (rows, output) = unsafe { (&INPUT[..count], OUTPUT) };
    // Keep the previous block intact if a malformed flag aborts this block.
    let mut sums = if reset == 1 { [0.0; 10] } else { output };
    let [
        input,
        out,
        cached,
        reasoning,
        last_input,
        last_cached,
        requests,
        reported,
        known,
        partial,
    ] = &mut sums;
    for &[i, o, cache, reason, flags] in rows {
        let bits = flags as u8;
        if bits > 3 || flags != bits as f64 {
            return false;
        }
        if bits & 2 != 0 {
            *last_input = -1.0;
            *last_cached = 0.0;
        }
        if bits & 1 != 0 {
            *partial = 1.0;
            *last_cached = -1.0;
        }
        // Reject the entire request if either sum exceeds JS safe integers.
        if !tokens(i, MAX_SAFE - *input) || !tokens(o, MAX_SAFE - *out) {
            *partial = 1.0;
            *last_cached = -1.0;
            continue;
        }
        *input += i;
        *out += o;
        *last_input = last_input.max(0.0) + i;
        *requests += 1.0;
        if tokens(cache, i) {
            *cached += cache;
            if *last_cached >= 0.0 {
                *last_cached += cache;
            }
            *reported += 1.0;
        } else {
            *last_cached = -1.0;
        }
        if tokens(reason, o) {
            *reasoning += reason;
            *known += 1.0;
        }
    }
    // SAFETY: the host only reads OUTPUT after run returns.
    unsafe { OUTPUT = sums };
    true
}
