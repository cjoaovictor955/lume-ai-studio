#![no_std]

mod chat_fold;
mod document;
mod passage;
mod terms;

use core::sync::atomic::{AtomicU8, AtomicU32, Ordering::Relaxed};

const LIMIT: usize = 65_536;

// The JS caller fills INPUT and reads OUTPUT between synchronous calls.
// Interior mutability keeps both exported buffers safe to share without static mut.
#[unsafe(no_mangle)]
pub static INPUT: [AtomicU8; LIMIT] = [const { AtomicU8::new(0) }; LIMIT];
#[unsafe(no_mangle)]
pub static OUTPUT: [AtomicU32; LIMIT] = [const { AtomicU32::new(0) }; LIMIT];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    let Some(scores) = INPUT.get(..count) else {
        return false;
    };
    let mut ends = [0usize; 256];
    for score in scores {
        ends[score.load(Relaxed) as usize] += 1;
    }
    let mut total = 0;
    for end in ends.iter_mut().rev() {
        total += *end;
        *end = total;
    }
    // Fill each score's range backwards so newer turns win ties.
    for (index, score) in scores.iter().enumerate() {
        let end = &mut ends[score.load(Relaxed) as usize];
        *end -= 1;
        OUTPUT[*end].store(index as u32, Relaxed);
    }
    true
}

// An oversized ranking needs only 256 global bucket boundaries. Count in
// the first pass and return the global destination of each row in the second.
static BUCKETS: [AtomicU32; 256] = [const { AtomicU32::new(0) }; 256];

#[unsafe(no_mangle)]
pub extern "C" fn histogram(count: usize, reset: u32) -> bool {
    let Some(scores) = INPUT.get(..count) else {
        return false;
    };
    if reset > 1 {
        return false;
    }
    if reset == 1 {
        for bucket in &BUCKETS {
            bucket.store(0, Relaxed);
        }
    }
    for score in scores {
        let bucket = &BUCKETS[score.load(Relaxed) as usize];
        let Some(next) = bucket.load(Relaxed).checked_add(1) else {
            return false;
        };
        bucket.store(next, Relaxed);
    }
    true
}

#[unsafe(no_mangle)]
pub extern "C" fn positions(count: usize, first: u32) -> bool {
    let Some(scores) = INPUT.get(..count) else {
        return false;
    };
    if first > 1 {
        return false;
    }
    if first == 1 {
        let mut total = 0u32;
        for bucket in BUCKETS.iter().rev() {
            let Some(next) = total.checked_add(bucket.load(Relaxed)) else {
                return false;
            };
            total = next;
            bucket.store(total, Relaxed);
        }
    }
    for (score, slot) in scores.iter().zip(&OUTPUT) {
        let bucket = &BUCKETS[score.load(Relaxed) as usize];
        let Some(index) = bucket.load(Relaxed).checked_sub(1) else {
            return false;
        };
        slot.store(index, Relaxed);
        bucket.store(index, Relaxed);
    }
    true
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
