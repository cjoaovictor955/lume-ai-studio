//! Resumable views. Only translate the newly parsed tail into UTF-8.
//! All offsets shared with React count UTF-16 units in the source snapshot.
use super::*;
use js_sys::JsString;

fn columns(header: &str) -> Option<Vec<u32>> {
    let plan = document_plan(header)?;
    if plan.first() != Some(&(Table as u32)) {
        return None;
    }
    let mut alignments = Vec::new();
    for record in plan.as_chunks::<3>().0 {
        // Keep interactive links in the same GFM tree throughout streaming.
        if record[0] == Link as u32 {
            return None;
        }
        if record[0] == HeadingCell as u32 {
            alignments.push(record[1]);
        }
    }
    Some(alignments)
}

fn table_words(plan: &[u32], used: u32, complete: bool) -> Option<(u32, u32)> {
    let words = used.checked_add(plan.len() as u32)?;
    if words > MAX_RECORDS as u32 * 3 {
        return None;
    }
    let mut stable = words;
    if !complete {
        let mut offset = 0;
        while offset < plan.len() {
            stable = used + offset as u32;
            offset = plan[offset + 2] as usize;
        }
    }
    Some((words, stable))
}

/// Row triples, new alignments, then [header end, tail start, reusable rows,
/// total words, sealed words, alignment count]. Zero alignments reuses the
/// caller's existing typed array.
#[wasm_bindgen]
pub fn table_snapshot(
    text: &JsString,
    old: &JsString,
    previous: &[u32],
    rows: u32,
    words: u32,
    stable: u32,
) -> Option<Vec<u32>> {
    let length = text.length();
    if length > 131_072 || !text.starts_with("|", 0) {
        return None;
    }
    let first = text.index_of("\n", 0);
    if first < 0 || !text.starts_with("|", first as u32 + 1) {
        return None;
    }
    let header = u32::try_from(text.index_of("\n", first + 1)).ok()?;
    let mut start = header + 1;
    let (mut keep, mut used) = (0, 0);
    let mut new_columns = Vec::new();
    let alignments = if !previous.is_empty() && text.slice(0, start) == old.slice(0, start) {
        let end = (old.last_index_of("\n", old.length() as i32) + 1) as u32;
        let open = end < old.length();
        if open && text.char_code_at(old.length()) == 10.0 && text.slice(0, old.length()) == *old {
            // The LF just sealed the previously open row unchanged.
            (start, keep, used) = (old.length() + 1, rows, words);
        } else if text.slice(0, end) == old.slice(0, end) {
            (start, keep, used) = (end, rows.saturating_sub(u32::from(open)), stable);
        }
        previous
    } else {
        new_columns = columns(&String::from(text.slice(0, header)))?;
        &new_columns
    };
    let mut plan = stream::stream_table_rows(&String::from(text.slice(start, length)), alignments)?;
    let (words, stable) = table_words(&plan, used, text.char_code_at(length - 1) == 10.0)?;
    plan.extend_from_slice(&new_columns);
    plan.extend([header, start, keep, words, stable, new_columns.len() as u32]);
    Some(plan)
}

/// Append the tail start and container type to the item scanner's trailer.
/// Revalidate the sealed prefix even when switching response versions.
#[wasm_bindgen]
pub fn item_snapshot(
    text: &JsString,
    old: &JsString,
    units: u32,
    marker: u8,
    words: u32,
) -> Option<Vec<u32>> {
    let length = text.length();
    if !(512..=131_072).contains(&length) {
        return None;
    }
    let reuse = units > 0 && units <= length && text.slice(0, units) == old.slice(0, units);
    let (start, marker, used) = if reuse {
        (units, marker, words)
    } else {
        (0, 0, 0)
    };
    let mut plan = stream::stream_items(&String::from(text.slice(start, length)), marker)?;
    let size = plan.len() - 3;
    if used as usize + size > MAX_RECORDS * 3 {
        return None;
    }
    let kind = match plan[size] as u8 {
        b'>' => Quote,
        b'.' | b')' => Ordered,
        _ => List,
    };
    plan[size + 1] += start;
    plan[size + 2] += used;
    plan.extend([start, kind as u32]);
    Some(plan)
}

// The dense scanner is optional and has a fixed input buffer. This path also
// handles sparse or oversized blocks, including lines longer than a window.
#[derive(Default)]
enum Line {
    #[default]
    Start,
    Indent(u8),
    Digits,
    ListMarker,
    Run(char, u32),
    Info(char, u32),
    Closing,
    Plain,
}

#[derive(Default)]
struct Blocks {
    cuts: Vec<u32>,
    offset: u32,
    line: Line,
    fence: Option<(char, u32)>,
    pending: bool,
}

impl Blocks {
    // A completed opener stays literal until an equally wide closing run.
    // Only a backtick in a backtick opener's info string is ambiguous.
    fn push(&mut self, chunk: &str, minimum: u32, length: u32) -> bool {
        use Line::*;
        for c in chunk.chars() {
            let at = self.offset;
            self.offset += c.len_utf16() as u32;
            if c == '\n' {
                let line = std::mem::take(&mut self.line);
                match (self.fence, line) {
                    (Some((_, width)), Run(_, n)) if n >= width => self.fence = None,
                    (Some(_), Closing) => self.fence = None,
                    (None, Run(ch, n) | Info(ch, n)) if n >= 3 => self.fence = Some((ch, n)),
                    (None, ListMarker) => return false,
                    _ => {}
                }
                if self.pending && self.offset < length {
                    self.cuts.push(self.offset);
                    self.pending = false;
                } else {
                    let start = self.cuts.last().copied().unwrap_or(0);
                    self.pending = self.fence.is_none() && at - start >= minimum;
                }
                continue;
            }
            self.pending = false;
            if let Some((marker, width)) = self.fence {
                self.line = match self.line {
                    Start if c == ' ' => Indent(1),
                    Indent(n) if c == ' ' && n < 3 => Indent(n + 1),
                    Start | Indent(_) if c == marker => Run(c, 1),
                    Run(_, n) if c == marker => Run(c, n + 1),
                    Run(_, n) if n >= width && matches!(c, ' ' | '\t') => Closing,
                    Closing if matches!(c, ' ' | '\t') => Closing,
                    _ => Plain,
                };
                continue;
            }
            self.line = match self.line {
                Start if matches!(c, ' ' | '\t' | '>') => return false,
                Start if matches!(c, '-' | '+' | '*') => ListMarker,
                Start | Digits if c.is_ascii_digit() => Digits,
                Digits if matches!(c, '.' | ')') => ListMarker,
                ListMarker if matches!(c, ' ' | '\t') => return false,
                Start if matches!(c, '~' | '\x60') => Run(c, 1),
                Run(ch, n) if c == ch => Run(ch, n + 1),
                Run(ch, n) if n >= 3 => Info(ch, n),
                Info('\x60', _) if c == '\x60' => return false,
                Info(ch, n) => Info(ch, n),
                _ if c == '<' => return false,
                _ => Plain,
            };
        }
        true
    }
}

#[wasm_bindgen]
extern "C" {
    type MarkdownText;
    #[wasm_bindgen(method, js_name = indexOf)]
    fn locate(this: &MarkdownText, needle: &JsString, start: u32) -> i32;
}

thread_local! {
    // A conservative prefilter. Only the full scanner may interpret containers,
    // inline HTML and fences. Plain paragraphs can stay in the JS string.
    static STRUCTURE: js_sys::RegExp = js_sys::RegExp::new(r"<|^[ \t>+*\x60~0-9-]", "m");
}

#[wasm_bindgen]
pub fn markdown_cuts(text: &JsString, minimum: u32) -> Vec<u32> {
    let length = text.length();
    let source = text.unchecked_ref::<MarkdownText>();
    if length <= 16_384 && STRUCTURE.with(|re| text.search(re) < 0) {
        let blank = JsString::from("\n\n");
        let mut cuts = Vec::new();
        let mut cursor = minimum;
        while cursor < length {
            let Ok(end) = u32::try_from(source.locate(&blank, cursor)) else {
                break;
            };
            if end + 2 >= length {
                break;
            }
            cuts.push(end + 2);
            cursor = end + 2 + minimum;
        }
        return cuts;
    }
    let lf = JsString::from("\n");
    let mut blocks = Blocks::default();
    // Outside fences '<' terminates the scan. Cache the next one instead
    // of searching the remaining text again for each paragraph.
    let mut html = text.index_of("<", 0) as u32;
    while blocks.offset < length {
        let start = blocks.offset;
        let Ok(end) = u32::try_from(source.locate(&lf, start)) else {
            break;
        };
        // Keep short, dense lines in one bounded pass. A split surrogate
        // is non-structural and still counts as one unit in each chunk.
        if end - start < 64 && (end != start || text.char_code_at(end + 1) == 10.0) {
            let stop = length.min(start + 8192);
            if !blocks.push(&String::from(text.slice(start, stop)), minimum, length) {
                break;
            }
            continue;
        }
        if end > start {
            blocks.pending = false;
            // Only the first unit of an ordinary line can introduce a
            // container or a fence. Leave the rest in its UTF-16 buffer.
            if matches!(blocks.line, Line::Start) {
                let first = u8::try_from(text.char_code_at(start) as u32).ok();
                if !matches!(
                    first,
                    Some(b'\t' | b' ' | b'*' | b'+' | b'-' | b'0'..=b'9' | b'>' | b'\x60' | b'~')
                ) {
                    blocks.line = Line::Plain;
                }
            }
            while blocks.offset < end && !matches!(blocks.line, Line::Plain) {
                let stop = end.min(blocks.offset + 256);
                let chunk = String::from(text.slice(blocks.offset, stop));
                if !blocks.push(&chunk, minimum, length) {
                    return blocks.cuts;
                }
            }
            if blocks.offset < end && blocks.fence.is_none() {
                if html < blocks.offset {
                    html = text.index_of("<", blocks.offset as i32) as u32;
                }
                if html < end {
                    break;
                }
            }
            blocks.offset = end;
        }
        if !blocks.push("\n", minimum, length) {
            break;
        }
    }
    blocks.cuts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_keeps_cell_alignment_and_declines_interactive_links() {
        assert_eq!(
            columns("| A | 🐈 | C |\n| :--- | :---: | ---: |"),
            Some(vec![1, 2, 3])
        );
        assert_eq!(columns("| [go](https://example.org) |\n| --- |"), None);
    }

    #[test]
    fn table_words_exclude_the_unfinished_row() {
        let plan = stream::stream_table_rows("| 🐈 |\n| x |", &[0]).unwrap();
        assert_eq!(table_words(&plan, 12, false), Some((30, 21)));
        assert_eq!(table_words(&plan, 12, true), Some((30, 30)));
        assert_eq!(table_words(&plan, MAX_RECORDS as u32 * 3, true), None);
    }

    #[test]
    fn fences_and_separators_resume_across_windows_in_utf16_units() {
        let mut blocks = Blocks::default();
        let prefix = "~~~~md\n🐈\n\ncode\n   ~~~~~ \t\n\n";
        let end = prefix.encode_utf16().count() as u32;
        for chunk in ["~~", "~~md\n🐈\n\ncode\n  ", " ~~~", "~~ \t\n", "\nend"] {
            assert!(blocks.push(chunk, 5, end + 3));
        }
        assert_eq!(blocks.cuts, [end]);
    }

    #[test]
    fn no_cut_after_an_ambiguous_container_or_invalid_fence_info() {
        for marker in ["- item", "23. item", "1)", "a<b", "\x60\x60\x60js\x60"] {
            let mut blocks = Blocks::default();
            let source = format!("abc\n\n{marker}\n\nmore");
            assert!(!blocks.push(&source, 3, source.len() as u32));
            assert_eq!(blocks.cuts, [5]);
        }
    }
}
