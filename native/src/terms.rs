//! A per-turn filter for substring search. A missing bit proves absence,
//! a present bit still requires the original exact string comparison.

use super::{INPUT, OUTPUT};
use core::sync::atomic::Ordering::Relaxed;

const WORDS: usize = 64;

fn slot(a: u32, b: u32, c: u32, d: u32) -> usize {
    ((a * 997 + b * 127 + c * 31 + d) as usize) % (WORDS * 32)
}

#[unsafe(no_mangle)]
pub extern "C" fn term_slot(tail: u32) -> usize {
    let [a, b, c, d] = tail.to_le_bytes();
    slot(a.into(), b.into(), c.into(), d.into())
}

#[unsafe(no_mangle)]
pub extern "C" fn term_filter(count: usize) -> usize {
    let Some(text) = INPUT.get(..count) else {
        return 0;
    };
    let mut bits = [0u32; WORDS];
    for gram in text.windows(4) {
        let key = slot(
            gram[0].load(Relaxed).into(),
            gram[1].load(Relaxed).into(),
            gram[2].load(Relaxed).into(),
            gram[3].load(Relaxed).into(),
        );
        bits[key / 32] |= 1 << (key % 32);
    }
    for (word, value) in OUTPUT.iter().zip(bits) {
        word.store(value, Relaxed);
    }
    WORDS
}
