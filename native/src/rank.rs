#![no_std]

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

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
