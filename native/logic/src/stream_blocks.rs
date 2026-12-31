//! Incremental Markdown sampling. Keep snapshots as JS strings so prefix
//! comparisons, slices and offsets use UTF-16, even across a split surrogate.
use crate::{arr, get, obj, prose::document::document_boundaries, text_len};
use js_sys::{Array, Function, JsString, Map, RegExp};
use wasm_bindgen::prelude::*;

const PAGE: u32 = 8192;
const LIMIT: u32 = 131_072;

thread_local! {
    static OPEN: RegExp = RegExp::new(
        r"^(?:[A-Za-z][^<\n]{0,512}\n\n)?(\x60{3,}|~{3,})[^\x60~\n]*\n", "");
    static END: RegExp = RegExp::new(r"^[ \t]*\n?$", "");
    static DEFINITION: RegExp = RegExp::new(r"^[ \t]*(?:(?:>|[-+*][ \t]|\d+[.)][ \t])[^\r\n]*)?\[","m");
    static LF: JsString = JsString::from("\n");
}

// A definition in a quote or list can resolve a link in an earlier block.
// Keep JS multiline semantics, including the Unicode line separators.
#[wasm_bindgen]
pub fn markdown_needs_context(text: &JsString) -> bool {
    // GFM removes a BOM only at the start of its input. A new parse at a
    // blank line could remove a literal BOM or miss an opening fence.
    text.includes("\r", 0)
        || text.includes("\u{feff}", 0)
        || (text.includes("[", 0)
            && (text.includes("[^", 0) || DEFINITION.with(|re| text.search(re) >= 0)))
}

struct Citation {
    url: JsValue,
    hostname: JsValue,
    host: JsValue,
    title: JsValue,
    cited: bool,
}

/// Use the same browser URL policy as inline links. Canonical URLs retain
/// query strings and fragments, even for multiple links to the same page.
#[wasm_bindgen]
pub fn research_links(sources: &JsValue, public_link: &Function) -> Result<Array, JsValue> {
    let slots = Map::new();
    let mut links: Vec<Citation> = Vec::new();
    for source in sources.unchecked_ref::<Array>().iter() {
        let raw = get(&source, "url");
        // Only accepted URLs enter this map. Repeated sources can update
        // their title and citation flag without reparsing a URL.
        let index = if let Some(slot) = slots.get(&raw).as_f64() {
            slot as usize
        } else {
            let link = public_link.call1(&JsValue::UNDEFINED, &raw)?;
            if link.is_undefined() {
                continue;
            }
            let url = get(&link, "href");
            let slot = if url != raw {
                slots.get(&url).as_f64()
            } else {
                None
            };
            let slot = if let Some(slot) = slot {
                slot as usize
            } else {
                let slot = links.len();
                if url != raw {
                    slots.set(&url, &slot.into());
                }
                let hostname = get(&link, "hostname").unchecked_into::<JsString>();
                let host = if hostname.starts_with("www.", 0) {
                    hostname.slice(4, hostname.length())
                } else {
                    hostname.clone()
                };
                links.push(Citation {
                    url,
                    hostname: hostname.into(),
                    host: host.into(),
                    title: "".into(),
                    cited: false,
                });
                slot
            };
            slots.set(&raw, &slot.into());
            slot
        };
        let row = &mut links[index];
        let cited = get(&source, "cited").is_truthy();
        let title = get(&source, "title");
        if title.is_string() && (cited || !row.title.is_truthy()) {
            let trimmed: JsValue = title.unchecked_ref::<JsString>().trim().into();
            if trimmed.is_truthy()
                && trimmed != raw
                && trimmed != row.host
                && trimmed != row.hostname
            {
                row.title = trimmed;
            }
        }
        row.cited |= cited;
    }
    // A link may become cited on its last appearance. Partition once after
    // merging, preserving first discovery order inside both groups.
    let out = Array::new_with_length(links.len() as u32);
    let mut next = [links.iter().filter(|row| row.cited).count() as u32, 0];
    for row in links {
        let slot = &mut next[usize::from(row.cited)];
        out.set(
            *slot,
            obj(&[
                ("url", row.url),
                ("host", row.host),
                ("title", row.title),
                ("cited", row.cited.into()),
            ]),
        );
        *slot += 1;
    }
    Ok(out)
}

// Keep the marker (which can be arbitrarily long) on the JS side too.
#[wasm_bindgen]
extern "C" {
    type FenceText;
    #[wasm_bindgen(method, js_name = indexOf)]
    fn locate(this: &FenceText, needle: &JsString, start: u32) -> i32;
}

fn fence(text: &JsString) -> Option<[u32; 2]> {
    let length = text.length();
    if length < 4096 {
        return None;
    }
    let open = OPEN.with(|pattern| text.match_(pattern))?;
    if text.includes("\r", 0) || text.includes("\0", 0) {
        return None;
    }
    let matches: &Array = open.unchecked_ref();
    let start = text_len(&matches.get(0));
    let marker = matches.get(1).unchecked_into::<JsString>();
    let close = text.unchecked_ref::<FenceText>().locate(&marker, start);
    let mut end = length;
    if close >= 0 {
        end = close as u32;
        if text.char_code_at(end - 1) != 10.0
            || !END.with(|pattern| text.slice(end + marker.length(), length).search(pattern) == 0)
        {
            return None;
        }
    }
    if text.char_code_at(end - 1) == 10.0 {
        end -= 1;
    }
    Some([start, end])
}

/// Return the literal range. The host keeps the actual GFM node and renderer.
#[wasm_bindgen]
pub fn compact_fence(text: &JsString) -> Option<Vec<u32>> {
    fence(text).map(Vec::from)
}

#[wasm_bindgen]
#[derive(Clone, Copy)]
pub enum MarkdownWindow {
    Unbroken,
    Global,
    Literal,
    Scan,
    Resume,
    Waiting,
}
use MarkdownWindow::*;

fn continuation(read: u32, newline: i32) -> (MarkdownWindow, u32) {
    // A blank line is only final after one following unit. Avoid repeatedly
    // transferring a growing incomplete line to the dense scanner.
    let count = ((newline + 3) as u32).saturating_sub(read);
    match count {
        0..=2 => (Waiting, 0),
        3..=LIMIT => (Resume, count),
        // Keep checking for references from the cursor, but rescan the
        // block normally if the delta exceeds the dense buffer.
        _ => (Resume, 0),
    }
}

fn dense(text: &JsString) -> bool {
    let source = text.unchecked_ref::<FenceText>();
    LF.with(|lf| {
        let mut next = 0;
        for _ in 0..16 {
            next = (source.locate(lf, next) + 1) as u32;
            if !(1..=512).contains(&next) {
                return false;
            }
        }
        true
    })
}

/// Return the mode, start of the open block and dense scanner input size.
/// Only reuse a cursor after comparing the whole prefix. An edit may
/// preserve sealed blocks while invalidating the cursor in the open tail.
#[wasm_bindgen]
pub fn markdown_window(text: &JsString, previous: &JsValue, minimum: u32) -> Vec<u32> {
    let length = text.length();
    let mut start = 0;
    let mut search = 0;
    let mut read = None;
    if previous.is_object() {
        let old = get(previous, "text").unchecked_into::<JsString>();
        let blocks = arr(previous, "blocks");
        let offset = if blocks.length() > 1 {
            old.length()
                .saturating_sub(text_len(&blocks.get(blocks.length() - 1)))
        } else {
            0
        };
        let cursor = get(previous, "cursor");
        if cursor.is_truthy() && length >= old.length() && text.slice(0, old.length()) == old {
            if cursor == "global" {
                return vec![Global as u32, 0, 0];
            }
            if cursor == "unbroken" {
                search = old.length().saturating_sub(1);
            } else {
                start = offset;
                read = get(&cursor, "read").as_f64().map(|n| n as u32);
            }
        } else if offset > 0 && length > offset && text.slice(0, offset) == old.slice(0, offset) {
            start = offset;
        }
    }
    let size = length - start;
    let split =
        read.is_some() || (size >= minimum && text.includes("\n\n", (start + search) as i32));
    if !split && start == 0 {
        return vec![Unbroken as u32, 0, 0];
    }
    // A tiny suffix may define a link referenced by an already sealed block.
    if markdown_needs_context(&text.slice(start + read.unwrap_or(0), length)) {
        return vec![Global as u32, 0, 0];
    }
    if !split {
        return vec![Literal as u32, start, 0];
    }
    let tail = text.slice(start, length);
    if let Some(read) = read {
        if size >= PAGE {
            let (mode, count) = continuation(read, tail.last_index_of("\n", size as i32 - 3));
            return vec![mode as u32, start, count];
        }
        return vec![Resume as u32, start, 0];
    }
    let literal = fence(&tail).is_some();
    let mode = if literal { Literal } else { Scan };
    let count =
        if (PAGE..=LIMIT).contains(&size) && (previous.is_object() || !literal) && dense(&tail) {
            size
        } else {
            0
        };
    vec![mode as u32, start, count]
}

fn page_cuts(
    mut cuts: Vec<u32>,
    length: u32,
    minimum: u32,
    mut scan: impl FnMut(u32, u32) -> Vec<u32>,
) -> Vec<u32> {
    let mut start = cuts.last().copied().unwrap_or(0);
    while length.saturating_sub(start) >= minimum {
        let stop = length.min(start.saturating_add(LIMIT));
        let window = scan(start, stop);
        let Some(&last) = window.last() else { break };
        cuts.extend(window.into_iter().map(|end| start + end));
        if stop == length {
            break;
        }
        start += last;
    }
    cuts
}

/// Validate sections after the ordinary scanner stops at a container.
/// Return [number of reusable sections, open section offset, new cuts...].
/// Each window reopens at the last safe boundary, never at the size cap.
#[wasm_bindgen]
pub fn stream_boundaries(text: &JsString, minimum: u32, last: u32, previous: &JsValue) -> Vec<u32> {
    let length = text.length();
    if length < minimum
        || !text.includes("\n\n", 0)
        || (length < PAGE && !text.includes("\n\n#", 0))
    {
        return Vec::new();
    }
    let mut keep = 0;
    let mut start = 0;
    if previous.is_object() {
        let blocks = arr(&get(previous, "sample"), "blocks");
        let display = arr(previous, "display");
        if blocks.length() == last + 1 && display.length() > blocks.length() {
            let old = blocks.get(last).unchecked_into::<JsString>();
            if text.slice(0, old.length()) == old {
                // Only the final display section is open. Derive its offset
                // without reading every sealed string through the bridge.
                keep = display.length() - 1 - last;
                start = old
                    .length()
                    .saturating_sub(text_len(&display.get(display.length() - 1)));
            }
        }
    }
    page_cuts(vec![keep, start], length, minimum, |start, stop| {
        let window = text.slice(start, stop);
        // Do not transcode a long growing table or code line when the
        // only blank lines are in its short introduction.
        if !window.includes("\n\n", minimum as i32)
            || (stop - start < PAGE && !window.includes("\n\n#", 0))
        {
            return Vec::new();
        }
        document_boundaries(&String::from(window), minimum)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn continuation_waits_for_a_complete_blank_line_and_lookahead() {
        assert!(matches!(continuation(4000, 3999), (Waiting, 0)));
        assert!(matches!(continuation(4000, 4000), (Resume, 3)));
        assert!(matches!(
            continuation(4000, 4000 + LIMIT as i32 - 3),
            (Resume, LIMIT)
        ));
        assert!(matches!(
            continuation(4000, 4000 + LIMIT as i32 - 2),
            (Resume, 0)
        ));
    }

    #[test]
    fn pages_resume_at_the_last_sealed_section() {
        let mut windows = Vec::new();
        let cuts = page_cuts(vec![2000], LIMIT + 6000, 1800, |start, stop| {
            windows.push((start, stop));
            vec![2000, 5000]
        });
        assert_eq!(windows, [(2000, LIMIT + 2000), (7000, LIMIT + 6000)]);
        assert_eq!(cuts, [2000, 4000, 7000, 9000, 12000]);
    }

    #[test]
    fn ambiguous_page_stops_even_if_more_input_remains() {
        let cuts = page_cuts(vec![2200], 2 * LIMIT, 1800, |_, _| Vec::new());
        assert_eq!(cuts, [2200]);
    }
}
