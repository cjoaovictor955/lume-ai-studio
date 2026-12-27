//! Page an immutable code block without copying the source through Wasm.
//! All positions and slices stay in the host's original UTF-16 units.
use js_sys::JsString;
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
    let term = query.trim().to_lower_case();
    let mut matches = Vec::new();
    if term.length() == 0 || term.index_of("\n", 0) >= 0 {
        return matches;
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
            matches.push(row);
            if next < 0 {
                break;
            }
            row += 1;
            from = next as u32 + 1;
        }
    }
    matches
}
