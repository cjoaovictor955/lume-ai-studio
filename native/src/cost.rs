#![no_std]

mod kernel;

const LIMIT: usize = 1024;
const SLOTS: usize = 130;
const RECENT: u8 = 8;
const PARTIAL: u8 = 16;
const TOOLS: u8 = 32;
const BYOK: u8 = 64;
const PARTIAL_MEDIA: u8 = 128;
const KIND_MASK: u8 = 7;
const MISSING: u8 = 0;
const TOKENS: u8 = 1;
const IMAGE: u8 = 3;
const REPORTED: u8 = 4;
const UNKNOWN: u8 = 5;

// Float64 fields shared with src/usage/nativeCost.ts. Slot zero holds all
// requests, slot one the last turn, then one slot per model in insertion order.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Cost {
    audio: f64,
    image: f64,
    input: f64,
    cached: f64,
    output: f64,
    web: f64,
    reported: f64,
    saved: f64,
    requests: f64,
    priced: f64,
    calls: f64,
    missing: f64,
    reported_count: f64,
    unknown_cache: f64,
    unpriced_tools: f64,
    byok: f64,
    unknown_rate: f64,
}
const _: () = assert!(size_of::<Cost>() == 17 * size_of::<f64>());

#[unsafe(no_mangle)]
pub static mut INPUT: [[f64; 10]; LIMIT] = [[0.0; 10]; LIMIT];
// SAFETY: Cost consists solely of f64 fields, each valid for all bit patterns.
#[unsafe(no_mangle)]
pub static mut OUTPUT: [Cost; SLOTS] = unsafe { core::mem::zeroed() };

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

fn add(sum: &mut Cost, row: &[f64; 10], flags: u8) {
    let &[
        _,
        _,
        input,
        output,
        cached,
        calls,
        price,
        cache_price,
        output_price,
        web_price,
    ] = row;
    if flags & PARTIAL != 0 {
        sum.missing += 1.0;
    }
    if flags & TOOLS != 0 {
        sum.unpriced_tools = 1.0;
    }
    let kind = flags & KIND_MASK;
    if kind == MISSING {
        sum.missing += 1.0;
        return;
    }
    sum.requests += 1.0;
    sum.calls += calls;
    if kind == UNKNOWN {
        sum.unknown_rate = 1.0;
        return;
    }
    sum.priced += 1.0;
    match kind {
        TOKENS => {
            let hit = if cached < 0.0 { 0.0 } else { cached };
            if input > 0.0 && cached < 0.0 && price != cache_price {
                sum.unknown_cache = 1.0;
            }
            sum.input += (input - hit) * price / 1e6;
            sum.cached += hit * cache_price / 1e6;
            sum.saved += hit * (price - cache_price) / 1e6;
            sum.output += output * output_price / 1e6;
            sum.web += calls * web_price;
        }
        REPORTED => {
            sum.reported += price;
            sum.reported_count += 1.0;
            if flags & BYOK != 0 {
                sum.byok = 1.0;
            }
        }
        _ => {
            if kind == IMAGE {
                sum.image += price;
            } else {
                sum.audio += price;
            }
            if flags & PARTIAL_MEDIA != 0 {
                sum.missing += 1.0;
            }
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    if count == 0 || count > LIMIT {
        return false;
    }
    // SAFETY: disjoint buffers, no host access during the synchronous call.
    let (rows, output) = unsafe { (&INPUT[..count], &mut OUTPUT[..]) };
    // The caller clears OUTPUT once. Never subtotal blocks, since reordering
    // floating-point additions can change the displayed cost near a tie.
    for row in rows {
        let slot = row[0] as usize;
        let flags = row[1] as u8;
        if slot == 1
            || slot >= SLOTS
            || row[0] != slot as f64
            || row[1] != flags as f64
            || flags & KIND_MASK > UNKNOWN
        {
            return false;
        }
        if slot == 0 {
            output[0].missing += 1.0;
            continue;
        }
        add(&mut output[slot], row, flags);
        add(&mut output[0], row, flags);
        if flags & RECENT != 0 {
            add(&mut output[1], row, flags);
        }
    }
    true
}
