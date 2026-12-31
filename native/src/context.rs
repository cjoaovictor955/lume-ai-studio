#![no_std]

// Only numeric turn metrics cross this boundary. Messages and conversations
// remain owned by the caller. OUTPUT is a selection mask in chronological order.
use core::sync::atomic::{AtomicU8, AtomicU32, AtomicU64, Ordering::Relaxed};

const LIMIT: usize = 16_384;
mod window;
use window::STRIDE;
const BLOCK: usize = 4096;
const TERMS: usize = 20;

// One row per query term. Process the history in bounded blocks even when
// the sliding window itself would exceed LIMIT.
#[unsafe(no_mangle)]
pub static MATCHES: [AtomicU8; BLOCK * TERMS] = [const { AtomicU8::new(0) }; BLOCK * TERMS];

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

// ORDER holds the two relevant columns of the substring filters. Compact
// matching indices in place: the output cursor never overtakes the read cursor.
#[unsafe(no_mangle)]
pub extern "C" fn candidates(count: usize, tail: u32, head: u32) -> i32 {
    if count > LIMIT / 2 || tail >= 32 || head >= 32 {
        return -1;
    }
    let mut used = 0;
    for i in 0..count {
        let a = ORDER[i].load(Relaxed);
        let b = ORDER[count + i].load(Relaxed);
        if (a >> tail) & (b >> head) & 1 != 0 {
            ORDER[used].store(i as u32, Relaxed);
            used += 1;
        }
    }
    used as i32
}

// The caller copies the scores before run() reuses OUTPUT and ORDER. Keep
// web-only points separate: the current provider is resolved by the caller.
#[unsafe(no_mangle)]
pub extern "C" fn score(count: usize, terms: usize) -> i32 {
    if count > BLOCK || terms > TERMS {
        return -1;
    }
    let mut pending = 0;
    for (index, result) in OUTPUT[..count].iter().enumerate() {
        let mut literal = 0;
        let mut web = 0;
        for row in 0..terms {
            match MATCHES[row * count + index].load(Relaxed) {
                0 => {}
                1 => literal += 1,
                2 => web += 1,
                _ => return -1,
            }
        }
        result.store(literal, Relaxed);
        if web != 0 {
            ORDER[pending].store((index as u32) << 8 | web, Relaxed);
            pending += 1;
        }
    }
    pending as i32
}

fn read(cell: &AtomicU64) -> f64 {
    f64::from_bits(cell.load(Relaxed))
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize, compact: u32) -> bool {
    if count > LIMIT || compact > 1 {
        return false;
    }
    let order = (compact == 1).then(|| {
        ORDER[..count]
            .iter()
            .map(|slot| slot.load(Relaxed) as usize)
    });
    let Some(totals) = window::select(
        |i| read(&INPUT[i]),
        &OUTPUT[..count],
        order,
        None,
        core::array::from_fn(|i| read(&PARAMS[i])),
    ) else {
        return false;
    };
    for (cell, value) in TOTALS.iter().zip(totals) {
        cell.store(value.to_bits(), Relaxed);
    }
    true
}

// The selection mask is also needed by excerpt ranking. Once that pass
// finishes we can reuse the score buffers for chronological turn indices.
#[unsafe(no_mangle)]
pub extern "C" fn positions(count: usize) -> i32 {
    if count > LIMIT {
        return -1;
    }
    let mut used = 0;
    for (i, flag) in OUTPUT[..count].iter().enumerate() {
        if flag.load(Relaxed) != 0 {
            ORDER[used].store(i as u32, Relaxed);
            used += 1;
        }
    }
    used as i32
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
