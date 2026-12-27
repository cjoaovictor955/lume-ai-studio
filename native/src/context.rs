#![no_std]

// Only numeric turn metrics cross this boundary. Messages and conversations
// remain owned by the caller. OUTPUT is a selection mask in chronological order.
use core::sync::atomic::{AtomicU8, AtomicU32, AtomicU64, Ordering::Relaxed};

const LIMIT: usize = 16_384;
const STRIDE: usize = 3;

#[unsafe(no_mangle)]
pub static INPUT: [AtomicU64; LIMIT * STRIDE] = [const { AtomicU64::new(0) }; LIMIT * STRIDE];
#[unsafe(no_mangle)]
pub static ORDER: [AtomicU32; LIMIT] = [const { AtomicU32::new(0) }; LIMIT];
#[unsafe(no_mangle)]
pub static OUTPUT: [AtomicU8; LIMIT] = [const { AtomicU8::new(0) }; LIMIT];
#[unsafe(no_mangle)]
pub static PARAMS: [AtomicU64; 6] = [const { AtomicU64::new(0) }; 6];
#[unsafe(no_mangle)]
pub static TOTALS: [AtomicU64; 3] = [const { AtomicU64::new(0) }; 3];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

fn read(cell: &AtomicU64) -> f64 {
    f64::from_bits(cell.load(Relaxed))
}

struct Window {
    tokens: f64,
    bytes: f64,
    available: f64,
    byte_limit: f64,
    reserve: f64,
    remaining: usize,
    over_budget: bool,
}

impl Window {
    fn take(&mut self, index: usize, pinned: bool) -> bool {
        if OUTPUT[index].load(Relaxed) != 0 {
            return true;
        }
        let tokens = self.tokens + read(&INPUT[index * STRIDE]);
        let bytes = self.bytes + read(&INPUT[index * STRIDE + 1]);
        // A provider measurement can be higher than the local estimate. In that
        // case adding the very last omitted turn would restore the rejected input.
        if !pinned
            && (tokens > self.available - self.reserve
                || bytes > self.byte_limit
                || (self.remaining == 1 && self.over_budget))
        {
            return false;
        }
        self.tokens = tokens;
        self.bytes = bytes;
        self.remaining -= 1;
        OUTPUT[index].store(1, Relaxed);
        true
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize, compact: u32) -> bool {
    if count > LIMIT || compact > 1 {
        return false;
    }
    let budget = read(&PARAMS[2]);
    let full = read(&PARAMS[5]);
    let mut window = Window {
        tokens: read(&PARAMS[0]),
        bytes: read(&PARAMS[1]),
        available: read(&PARAMS[3]),
        byte_limit: read(&PARAMS[4]),
        reserve: 0.0,
        remaining: count,
        over_budget: full > budget,
    };
    for (i, chosen) in OUTPUT[..count].iter().enumerate() {
        chosen.store(0, Relaxed);
        if read(&INPUT[i * STRIDE + 2]) != 0.0 {
            window.take(i, true);
        }
    }
    if compact == 1 && count > 0 {
        let last = count - 1;
        window.take(last, false);
        window.take(0, false);
        // The context budget is nonnegative. Reserve at most ten percent,
        // after the first and last exchanges have had a chance to fit.
        let cap = (budget * 0.1) as u32;
        window.reserve = (window.available - window.tokens)
            .min(cap.min(2100) as f64)
            .max(0.0);
        for i in (last.saturating_sub(5)..last).rev() {
            window.take(i, false);
        }
        for slot in &ORDER[..count] {
            let index = slot.load(Relaxed) as usize;
            if index >= count {
                return false;
            }
            window.take(index, false);
        }
    } else {
        // Sliding windows must stop at the first gap, even if older turns fit.
        for i in (0..count).rev() {
            if !window.take(i, false) {
                break;
            }
        }
    }
    if window.remaining == 0 {
        window.tokens = full;
    }
    for (cell, value) in TOTALS
        .iter()
        .zip([window.tokens, window.bytes, window.reserve])
    {
        cell.store(value.to_bits(), Relaxed);
    }
    true
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
