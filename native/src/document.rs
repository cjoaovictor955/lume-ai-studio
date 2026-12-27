//! Fast projection for Latin queries over UTF-8 document windows.
//! Only the scoring copy changes. The UI and attachments retain the source.

use super::INPUT;
use core::sync::atomic::{AtomicU8, Ordering::Relaxed};

// The query alphabet excludes '~'. A Latin letter with no ASCII equivalent
// must still join its neighbors into one word. Escape literal tildes to spaces.
pub(super) const LETTER: u8 = b'~';

pub(super) fn accent(second: u8) -> Option<u8> {
    // UTF-8 C3 80..BF covers U+00C0..U+00FF. U+00DF is ß, unlike ÿ.
    const BASE: &[u8; 32] = b"aaaaaa?ceeeeiiii?nooooo??uuuuy?y";
    if !(0x80..=0xbf).contains(&second) || second == 0x9f {
        return None;
    }
    let base = BASE[(second & 31) as usize];
    (base != b'?').then_some(base)
}

enum Symbol {
    Byte(u8),
    Omit,
}

fn symbol<'a>(first: u8, iter: &mut impl Iterator<Item = &'a AtomicU8>) -> Option<Symbol> {
    // Decode only exceptional scalars. Unknown letters may change word
    // boundaries, so leave them to the complete Unicode implementation.
    let width = match first {
        0xc2..=0xdf => 2,
        0xe0..=0xef => 3,
        0xf0..=0xf4 => 4,
        _ => return None,
    };
    let mut bytes = [first; 4];
    for byte in &mut bytes[1..width] {
        *byte = iter.next()?.load(Relaxed);
    }
    let scalar = core::str::from_utf8(&bytes[..width]).ok()?.chars().next()?;
    match scalar as u32 {
        0x00aa | 0x00b5 | 0x00ba => Some(Symbol::Byte(LETTER)),
        // The original NFD tokenizer removes marks, including emoji selectors.
        0x0300..=0x036f | 0xfe00..=0xfe0f => Some(Symbol::Omit),
        // These ranges contain no letters, ASCII digits, underscores or hyphens.
        0x00a0..=0x00a9
        | 0x00ab..=0x00b4
        | 0x00b6..=0x00b9
        | 0x00bb..=0x00bf
        | 0x2000..=0x206f
        | 0x20a0..=0x20cf
        | 0x2190..=0x21ff
        | 0x2600..=0x26ff
        | 0x1f300..=0x1faff => Some(Symbol::Byte(b' ')),
        _ => None,
    }
}

// UTF-8 byte offsets must follow the same UTF-16 boundaries as String.slice.
// A supplementary scalar straddling either boundary belongs to the next slice.
// Only streamed windows need the pair filter and the overlapping byte cursor.
#[inline]
pub(super) fn project(
    input: &[AtomicU8],
    separators: bool,
    mut pairs: Option<&mut [u32; 128]>,
) -> Option<(usize, usize)> {
    let mut written = 0;
    let mut previous = 0;
    let mut remaining = 2150;
    let mut advance = 0;
    let mut iter = input.iter();
    while let Some(unit) = iter.next() {
        let first = unit.load(Relaxed);
        if pairs.is_some() {
            if remaining == 0 || (remaining == 1 && first >= 0xf0) {
                if advance != 0 {
                    break;
                }
                advance = input.len() - iter.len() - 1;
                remaining += 250;
            }
            remaining -= 1 + usize::from(first >= 0xf0);
        }
        let c = match first {
            LETTER if separators => b' ',
            ascii @ 0..=127 => ascii.to_ascii_lowercase(),
            0xc3 => {
                let second = iter.next()?.load(Relaxed);
                match second {
                    0x97 | 0xb7 if separators => b' ', // × and ÷
                    0x80..=0xbf if separators => accent(second).unwrap_or(LETTER),
                    _ => accent(second)?,
                }
            }
            other if separators => match symbol(other, &mut iter)? {
                Symbol::Byte(value) => value,
                Symbol::Omit => continue,
            },
            _ => return None,
        };
        input[written].store(c, Relaxed);
        if let Some(pairs) = pairs.as_deref_mut() {
            pairs[previous] |= 1 << (c & 31);
            previous = c as usize;
        }
        written += 1;
    }
    Some((written, advance))
}

// Exact lowercase NFD without marks for the original Latin adapter.
#[unsafe(no_mangle)]
pub extern "C" fn fold_latin(count: usize) -> usize {
    INPUT
        .get(..count)
        .and_then(|input| project(input, false, None))
        .map_or(0, |p| p.0)
}

// ASCII terms only. A projection containing only marks is a valid empty key.
#[unsafe(no_mangle)]
pub extern "C" fn document_key(count: usize) -> i32 {
    INPUT
        .get(..count)
        .and_then(|input| project(input, true, None))
        .map_or(-1, |p| p.0 as i32)
}
