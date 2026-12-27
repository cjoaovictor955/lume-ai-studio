//! Exact chat keys for Latin text with typographic punctuation. The caller
//! retries from its original string on any unsupported byte or partial input.

use super::{INPUT, document::accent};
use core::sync::atomic::Ordering::Relaxed;

fn fold(count: usize) -> Option<usize> {
    let input = INPUT.get(..count)?;
    let mut written = 0;
    let mut bytes = input.iter().map(|unit| unit.load(Relaxed));
    while let Some(first) = bytes.next() {
        let byte = match first {
            ascii @ 0..=127 => ascii.to_ascii_lowercase(),
            0xc3 => accent(bytes.next()?)?,
            0xe2 => {
                // En/em dashes, curly quotes and ellipsis survive NFD verbatim.
                let middle = bytes.next()?;
                let last = bytes.next()?;
                if middle != 0x80 || !matches!(last, 0x93 | 0x94 | 0x98 | 0x99 | 0x9c | 0x9d | 0xa6)
                {
                    return None;
                }
                input[written].store(first, Relaxed);
                input[written + 1].store(middle, Relaxed);
                written += 2;
                last
            }
            _ => return None,
        };
        input[written].store(byte, Relaxed);
        written += 1;
    }
    Some(written)
}

#[unsafe(no_mangle)]
pub extern "C" fn fold_punctuated(count: usize) -> usize {
    fold(count).unwrap_or(0)
}
