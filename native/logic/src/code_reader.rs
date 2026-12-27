//! Page an immutable code block without copying the source through Wasm.
//! All positions and slices stay in the host's original UTF-16 units.
use js_sys::{JsString, Uint32Array};
use wasm_bindgen::prelude::*;

// Passing the needle as a JS string also preserves unpaired surrogates.
#[wasm_bindgen]
extern "C" {
    type CodeText;
    #[wasm_bindgen(method, js_name = indexOf)]
    fn locate(this: &CodeText, needle: &JsString, start: u32) -> i32;
}

// [line count, start of page 0, start of page 1, ...]. Markdown supplies a
// final LF which belongs to the last row, not to an extra empty row.
#[wasm_bindgen]
pub fn code_pages(text: &JsString, size: u32) -> Vec<u32> {
    let size = size.max(1);
    let lf = JsString::from("\n");
    let end = text.length();
    let source = text.unchecked_ref::<CodeText>();
    let mut pages = vec![1, 0];
    let mut start = 0;
    loop {
        let next = source.locate(&lf, start);
        if next < 0 || next as u32 + 1 == end {
            break;
        }
        start = next as u32 + 1;
        if pages[0] % size == 0 {
            pages.push(start);
        }
        pages[0] += 1;
    }
    pages
}

// Return one zero-based hit per matching line. Count newlines in the folded
// page itself: Unicode lowercasing can change offsets (e.g. İ -> i + dot).
#[wasm_bindgen]
pub fn code_matches(text: &JsString, size: u32, pages: &[u32], query: &JsString) -> Vec<u32> {
    let mut matches = Vec::new();
    matching_rows(text, size, pages, query, |row| matches.push(row));
    matches
}

fn matching_rows(
    text: &JsString,
    size: u32,
    pages: &[u32],
    query: &JsString,
    mut emit: impl FnMut(u32),
) {
    let term = query.trim().to_lower_case();
    if term.length() == 0 || term.index_of("\n", 0) >= 0 {
        return;
    }
    let end = text.length();
    let lf = JsString::from("\n");
    for (page, &start) in pages.iter().skip(1).enumerate() {
        let stop = pages.get(page + 2).copied().unwrap_or(end);
        let folded = text.slice(start, stop).to_lower_case();
        let source = folded.unchecked_ref::<CodeText>();
        let mut row = page as u32 * size.max(1);
        let mut from = 0;
        loop {
            let hit = source.locate(&term, from);
            if hit < 0 {
                break;
            }
            let mut next = source.locate(&lf, from);
            while next >= 0 && next < hit {
                row += 1;
                next = source.locate(&lf, next as u32 + 1);
            }
            emit(row);
            if next < 0 {
                break;
            }
            row += 1;
            from = next as u32 + 1;
        }
    }
}

// Each group of 128 lines stores [four masks, cumulative hit count].
// Grouping is independent of the reader's display page size.
const WORDS: u32 = 4;
const ROWS: u32 = WORDS * u32::BITS;
const STRIDE: u32 = WORDS + 1;

fn mark_row(blocks: &mut [u32], row: u32) {
    let word = row / ROWS * STRIDE + row % ROWS / u32::BITS;
    if let Some(mask) = blocks.get_mut(word as usize) {
        *mask |= 1 << (row % u32::BITS);
    }
}

// Keep [count, rows...] until a bitmap would use strictly less space.
// This bounds the temporary list too, even when every line matches.
#[wasm_bindgen]
pub fn code_match_index(text: &JsString, size: u32, pages: &[u32], query: &JsString) -> Vec<u32> {
    let limit = pages.first().copied().unwrap_or(0).div_ceil(ROWS) * STRIDE;
    let mut index = vec![0u32];
    matching_rows(text, size, pages, query, |row| {
        if index[0] < limit {
            index.push(row);
        } else {
            if index[0] == limit {
                let rows = std::mem::replace(&mut index, vec![0; limit as usize + 1]);
                index[0] = limit;
                for &previous in &rows[1..] {
                    mark_row(&mut index[1..], previous);
                }
            }
            mark_row(&mut index[1..], row);
        }
        index[0] += 1;
    });
    if index[0] > limit {
        let mut total = 0;
        for block in index[1..].as_chunks_mut::<{ STRIDE as usize }>().0 {
            total += block[..WORDS as usize]
                .iter()
                .map(|m| m.count_ones())
                .sum::<u32>();
            block[WORDS as usize] = total;
        }
    }
    index
}

// Read only the requested rank from the host array. Passing &[u32] here
// would copy the entire result back into Wasm for every navigation step.
#[wasm_bindgen]
pub fn code_match_at(index: &Uint32Array, rank: u32) -> Option<u32> {
    let count = index.get_index(0);
    if rank >= count {
        return None;
    }
    if index.length() == count + 1 {
        return Some(index.get_index(rank + 1));
    }
    let mut lo = 0;
    let mut hi = (index.length() - 1) / STRIDE;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if index.get_index((mid + 1) * STRIDE) <= rank {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    let block = lo * STRIDE + 1;
    let mut skip = if lo == 0 {
        rank
    } else {
        rank.checked_sub(index.get_index(block - 1))?
    };
    for word in 0..WORDS {
        let mut mask = index.get_index(block + word);
        let count = mask.count_ones();
        if skip < count {
            for _ in 0..skip {
                mask &= mask - 1;
            }
            return Some(lo * ROWS + word * u32::BITS + mask.trailing_zeros());
        }
        skip -= count;
    }
    None
}
