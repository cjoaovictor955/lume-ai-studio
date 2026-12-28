//! Normalization and whole-word and phrase bonuses for ASCII-compatible passages.
//! Each call builds a small stack dictionary. No persistent query or heap.

use super::{
    INPUT, OUTPUT,
    document::{LETTER, project},
};
use core::sync::atomic::{AtomicU8, Ordering::Relaxed};

type Bytes = [AtomicU8];
const MAX_TERMS: usize = 24;
const MAX_WORDS: usize = 96; // query followed by optional ignored words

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
pub extern "C" fn passage(start: usize, end: usize, terms: usize, projected: u32) -> f64 {
    score(start, end, terms, projected == 1, None)
}

// The stream decoder handles UTF-8 validation. On an unsupported character
// leave scoring to the Unicode path, without advancing the source cursor.
#[unsafe(no_mangle)]
pub extern "C" fn document_window(start: usize, end: usize, terms: usize, whole_only: u32) -> f64 {
    let Some(input) = INPUT.get(start..end) else {
        return -1.0;
    };
    let mut pairs = [0u32; 128];
    let Some((written, advance)) = project(input, true, Some(&mut pairs)) else {
        return -1.0;
    };
    if input.is_empty() || whole_only > 1 {
        return -1.0;
    }
    // A complete PDF passage or final chunk may fit before the overlap.
    let advance = if advance == 0 { input.len() } else { advance };
    OUTPUT[0].store(advance as u32, Relaxed);
    score(
        start,
        start + written,
        terms,
        true,
        Some((whole_only == 1, &pairs)),
    )
}

fn score(
    start: usize,
    end: usize,
    terms: usize,
    projected: bool,
    window: Option<(bool, &[u32; 128])>,
) -> f64 {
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
    // Any missing pair rules out a substring. Collisions only cost a full check.
    let mut possible = 0u32;
    if let Some((_, pairs)) = window {
        for (i, term) in words[..terms].iter().enumerate() {
            if term.windows(2).all(|p| {
                let first = (p[0].load(Relaxed) & 127) as usize;
                pairs[first] & (1 << (p[1].load(Relaxed) & 31)) != 0
            }) {
                possible |= 1 << i;
            }
        }
        if possible == 0 {
            return 0.0;
        }
    }
    // A missing pair rules out the phrase. Once every possible term has
    // a whole match, nothing later in the window can improve the score.
    let phrase_impossible = possible != (1 << terms) - 1;
    let mut seen = 0u32;
    let mut consecutive = 0;
    let mut pos = start;
    while pos < end {
        let first = pos;
        let mut valid = false;
        while pos < end {
            let b = INPUT[pos].load(Relaxed);
            let letter = b.is_ascii_alphanumeric() || (projected && b == LETTER);
            if !letter && !matches!(b, b'_' | b'-') {
                break;
            }
            valid |= letter;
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
            if phrase_impossible && seen == possible {
                break;
            }
            // Terms are distinct, so only the first one can restart a phrase.
            consecutive = if id == consecutive {
                consecutive + 1
            } else {
                usize::from(id == 0)
            };
            if consecutive == terms {
                let bonus = if terms > 1 { 0.25 } else { 0.0 };
                return terms as f64 + bonus + if window.is_some() { 0.5 } else { 0.0 };
            }
        }
    }
    let whole = seen.count_ones() as f64;
    let Some((whole_only, _)) = window else {
        return whole;
    };
    if !whole_only {
        for (i, term) in words[..terms].iter().enumerate() {
            if possible & !seen & (1 << i) != 0
                && INPUT[start..end].windows(term.len()).any(|w| same(term, w))
            {
                seen |= 1 << i;
            }
        }
    }
    seen.count_ones() as f64 + whole / (2 * terms) as f64
}
