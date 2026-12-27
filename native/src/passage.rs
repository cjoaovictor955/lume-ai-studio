//! Normalization and whole-word and phrase bonuses for ASCII-compatible passages.
//! Each call builds a small stack dictionary. No persistent query or heap.

use super::INPUT;
use core::sync::atomic::{AtomicU8, Ordering::Relaxed};

type Bytes = [AtomicU8];
const MAX_TERMS: usize = 24;
const MAX_WORDS: usize = 96; // query followed by optional ignored words

// UTF-8 C3 80..BF encodes U+00C0..U+00FF. Only accept characters whose
// lowercase NFD form without marks is exactly one ASCII byte. A zero result
// asks JS to normalize the original text with its full Unicode tables.
#[unsafe(no_mangle)]
pub extern "C" fn fold_latin(count: usize) -> usize {
    let Some(input) = INPUT.get(..count) else {
        return 0;
    };
    const BASE: &[u8; 32] = b"aaaaaa?ceeeeiiii?nooooo??uuuuy?y";
    let mut written = 0;
    let mut iter = input.iter();
    while let Some(unit) = iter.next() {
        let c = match unit.load(Relaxed) {
            ascii @ 0..=127 => ascii.to_ascii_lowercase(),
            0xc3 => {
                let Some(second) = iter.next() else {
                    return 0;
                };
                let b = second.load(Relaxed);
                // U+00DF is ß, unlike U+00FF (ÿ).
                if !(0x80..=0xbf).contains(&b) || b == 0x9f {
                    return 0;
                }
                let base = BASE[(b & 31) as usize];
                if base == b'?' {
                    return 0;
                }
                base
            }
            _ => return 0,
        };
        input[written].store(c, Relaxed);
        written += 1;
    }
    written
}

fn word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')
}

// Only a bucket selector. Equality always compares the complete token.
fn bucket(word: &Bytes) -> usize {
    (word[0].load(Relaxed) as usize * 31 + word.len()) & 255
}

fn same(a: &Bytes, b: &Bytes) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(x, y)| x.load(Relaxed) == y.load(Relaxed))
}

// INPUT[..start] holds space-terminated query terms then stop words.
// INPUT[start..end] is the folded text. -1 requests the Unicode fallback.
#[unsafe(no_mangle)]
pub extern "C" fn passage(start: usize, end: usize, terms: usize) -> f64 {
    if !(1..=MAX_TERMS).contains(&terms) || start > end || end > INPUT.len() {
        return -1.0;
    }
    let mut words: [&Bytes; MAX_WORDS] = [&[]; MAX_WORDS];
    let mut heads = [0u8; 256];
    let mut next = [0u8; MAX_WORDS];
    let mut count = 0;
    let mut begin = 0;
    for (i, byte) in INPUT[..start].iter().enumerate() {
        if byte.load(Relaxed) != b' ' {
            continue;
        }
        if i - begin < 2 || count == MAX_WORDS {
            return -1.0;
        }
        words[count] = &INPUT[begin..i];
        let slot = &mut heads[bucket(words[count])];
        next[count] = *slot;
        count += 1;
        *slot = count as u8;
        begin = i + 1;
    }
    if begin != start || count < terms {
        return -1.0;
    }
    let mut seen = 0u32;
    let mut consecutive = 0;
    let mut pos = start;
    while pos < end {
        let first = pos;
        let mut valid = false;
        while pos < end {
            let b = INPUT[pos].load(Relaxed);
            if !word_byte(b) {
                break;
            }
            valid |= b.is_ascii_alphanumeric();
            pos += 1;
        }
        let word = &INPUT[first..pos];
        pos += 1;
        if word.len() < 2 || !valid {
            continue;
        }
        let mut link = heads[bucket(word)];
        while link != 0 && !same(word, words[link as usize - 1]) {
            link = next[link as usize - 1];
        }
        if link == 0 {
            consecutive = 0;
        } else if link as usize <= terms {
            let id = link as usize - 1;
            seen |= 1 << id;
            // Terms are distinct, so only the first one can restart a phrase.
            consecutive = if id == consecutive {
                consecutive + 1
            } else {
                usize::from(id == 0)
            };
            if consecutive == terms {
                return terms as f64 + if terms > 1 { 0.25 } else { 0.0 };
            }
        }
    }
    seen.count_ones() as f64
}
