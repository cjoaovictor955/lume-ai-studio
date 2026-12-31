//! Conservative fast path for the common, self-contained parts of a reply.
//! No HTML or attributes cross the bridge. Uncertain constructs go back to
//! the full GFM renderer, including the rest of their block for context.
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Prose {
    Text,
    Bold,
    Em,
    Code,
    Paragraph,
    H1,
    H2,
    H3,
    H4,
    H5,
    H6,
    List,
    Ordered,
    Item,
    Quote,
    Link,
    Fence,
    Table,
    Head,
    Body,
    Row,
    HeadingCell,
    Cell,
}
use Prose::*;

const MAX_RECORDS: usize = 8192;

// Preorder triples: leaf nodes reference the original JS string in UTF-16
// units. Containers carry the exclusive word offset after their children.
// Nesting is bounded by construction (table, section, row, cell, inline).
#[derive(Default)]
struct Plan {
    words: Vec<u32>,
    offset: u32,
    document: bool,
}

impl Plan {
    fn begin(&mut self, tag: Prose) -> usize {
        self.words.extend([tag as u32, 0, 0]);
        self.words.len() - 1
    }

    fn end(&mut self, at: usize) {
        self.words[at] = self.words.len() as u32;
    }

    fn leaf(&mut self, tag: Prose, text: &str) -> Option<()> {
        if self.words.len() >= MAX_RECORDS * 3 {
            return None;
        }
        let start = self.offset;
        self.offset += text.encode_utf16().count() as u32;
        self.words.extend([tag as u32, start, self.offset]);
        Some(())
    }

    fn inline(&mut self, mut source: &str) -> Option<()> {
        // Only paired, isolated emphasis delimiters. A partial token during
        // streaming must never change how a neighboring token is interpreted.
        while let Some(at) = source.find(['*', '`', '[']) {
            let (before, rest) = source.split_at(at);
            if !before.is_empty() {
                self.leaf(Text, before)?
            }
            if rest.starts_with('[') {
                if !self.document || before.ends_with('!') || !literal(before) {
                    return None;
                }
                source = self.link(rest)?;
                continue;
            }
            let (tag, marker) = if rest.starts_with('`') {
                (Code, "`")
            } else if rest.starts_with("**") {
                (Bold, "**")
            } else {
                (Em, "*")
            };
            let after = &rest[marker.len()..];
            let close = after.find(marker)?;
            let inner = &after[..close];
            let tail = &after[close + marker.len()..];
            if inner.is_empty()
                || inner.contains('\n')
                || tail.starts_with(marker.as_bytes()[0] as char)
            {
                return None;
            }
            if tag == Code {
                if inner.starts_with(' ') || inner.ends_with(' ') {
                    return None;
                }
            } else if !before
                .chars()
                .next_back()
                .is_none_or(|c| c.is_ascii_whitespace() || "([“\"".contains(c))
                || !tail
                    .chars()
                    .next()
                    .is_none_or(|c| c.is_ascii_whitespace() || ".,:;!?)”\"".contains(c))
                || inner.starts_with(char::is_whitespace)
                || inner.ends_with(char::is_whitespace)
                || inner.contains(['*', '`'])
                || !literal(inner)
            {
                return None;
            }
            if !literal(before) {
                return None;
            }
            self.offset += marker.len() as u32;
            self.leaf(tag, inner)?;
            self.offset += marker.len() as u32;
            source = tail;
        }
        if !literal(source) {
            return None;
        }
        if !source.is_empty() {
            self.leaf(Text, source)?
        }
        Some(())
    }
}

fn literal(text: &str) -> bool {
    !text.contains(['[', ']', '<', '>', '&', '@', '\\', '_', '~', '|'])
        && !text.contains("://")
        && !text
            .as_bytes()
            .windows(4)
            .any(|w| w.eq_ignore_ascii_case(b"www."))
}

// Lists must be tight, flat, with a single space after the marker.
fn marker(line: &str) -> Option<(char, usize)> {
    let bytes = line.as_bytes();
    let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
    let symbol = *bytes.get(digits)?;
    let list = if digits == 0 {
        matches!(symbol, b'-' | b'+' | b'*')
    } else {
        digits <= 9 && matches!(symbol, b'.' | b')')
    };
    if list && bytes.get(digits + 1).is_none_or(|c| *c == b' ') {
        Some((symbol as char, digits + 2))
    } else {
        None
    }
}

fn plain_line(line: &str) -> bool {
    !line.is_empty()
        && !line.starts_with([' ', '#', '>', '-', '=', '~', '_'])
        && !line.ends_with(' ')
        && marker(line).is_none()
        && !line.starts_with("```")
}

fn heading(block: &str) -> Option<(Prose, usize)> {
    let level = block.as_bytes().iter().take_while(|&&c| c == b'#').count();
    let tag = *[H1, H2, H3, H4, H5, H6].get(level.checked_sub(1)?)?;
    let body = block.get(level + 1..)?;
    if block.as_bytes().get(level) != Some(&b' ')
        || body.is_empty()
        || body.starts_with(' ')
        || body.ends_with([' ', '#'])
        || body.contains('\n')
    {
        return None;
    }
    Some((tag, level + 1))
}

#[wasm_bindgen]
pub fn prose_plan(text: &str) -> Option<Vec<u32>> {
    plan(text, false)
}

// History can use richer blocks without remounting an open code viewer or
// moving keyboard focus when the next token changes the parse tree.
#[wasm_bindgen]
pub fn document_plan(text: &str) -> Option<Vec<u32>> {
    plan(text, true)
}

pub(crate) mod document;
mod layout;
#[path = "prose_stream.rs"]
mod snapshots;
mod stream;

fn plan(text: &str, document: bool) -> Option<Vec<u32>> {
    if text.len() > 524288 || text.contains(['\t', '\r', '\0', '\u{feff}']) {
        return None;
    }
    let mut out = Plan {
        document,
        ..Plan::default()
    };
    let mut last_list = None;
    for chunk in text.split("\n\n") {
        let mut block = chunk.trim_matches('\n');
        out.offset += (chunk.len() - chunk.trim_start_matches('\n').len()) as u32;
        // ATX headings end at the first LF even without a blank line. Only
        // consume them at the start, never inside a fence or another block.
        while block.starts_with('#') {
            let (line, rest) = block.split_once('\n').unwrap_or((block, ""));
            let (tag, skip) = heading(line)?;
            let head = out.begin(tag);
            out.offset += skip as u32;
            out.inline(&line[skip..])?;
            out.end(head);
            out.offset += u32::from(!rest.is_empty());
            last_list = None;
            block = rest;
        }
        let list = marker(block.lines().next().unwrap_or_default());
        if block.is_empty() {
            out.offset += 2;
            continue;
        } else if document && block.starts_with('|') {
            out.table(block)?;
        } else if document && block.starts_with("> ") {
            out.quote(&block[2..])?;
        } else if document && (block.starts_with("```") || block.starts_with("~~~")) {
            out.fence(block)?;
        } else if let Some((symbol, _)) = list {
            if last_list == Some(symbol) {
                return None;
            }
            let ordered = matches!(symbol, '.' | ')');
            if ordered && !block.starts_with('1') {
                return None;
            }
            if ordered && block.as_bytes().get(1) != Some(&(symbol as u8)) {
                return None;
            }
            let parent = out.begin(if ordered { Ordered } else { List });
            for (i, line) in block.split('\n').enumerate() {
                let (prefix, len) = marker(line)?;
                let body = line.get(len..)?;
                if prefix != symbol || !plain_line(body) {
                    return None;
                }
                out.offset += len as u32 + u32::from(i != 0);
                let item = out.begin(Item);
                out.inline(body)?;
                out.end(item);
            }
            out.end(parent);
        } else {
            if !block.split('\n').all(plain_line) {
                return None;
            }
            let p = out.begin(Paragraph);
            out.inline(block)?;
            out.end(p);
        }
        last_list = list.map(|p| p.0);
        out.offset += 2;
    }
    Some(out.words)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adjacent_headings_end_at_the_line_break_in_utf16() {
        let words = prose_plan("# 🚀\n## B\nOi").unwrap();
        assert_eq!(
            words,
            [
                H1 as u32,
                0,
                6,
                Text as u32,
                2,
                4,
                H2 as u32,
                0,
                12,
                Text as u32,
                8,
                9,
                Paragraph as u32,
                0,
                18,
                Text as u32,
                10,
                12,
            ]
        );
    }

    #[test]
    fn offsets_refer_to_utf16_and_resume_after_blank_lines() {
        let plan = prose_plan("🦀\n\n\n**Olá**").unwrap();
        assert_eq!(
            plan,
            [
                Paragraph as u32,
                0,
                6,
                Text as u32,
                0,
                2,
                Paragraph as u32,
                0,
                12,
                Bold as u32,
                7,
                10
            ]
        );
    }

    #[test]
    fn refuses_ambiguous_input_and_bounds_expansion() {
        for value in [
            "####### h",
            "-",
            "1.",
            "#",
            "1. - a",
            "a\t",
            "   a",
            "## 🦀 #",
            "*a*b",
            "**x",
            "- a\n\n- b",
        ] {
            assert_eq!(prose_plan(value), None, "{value:?}");
        }
        assert!(prose_plan(&"a\n\n".repeat(MAX_RECORDS)).is_none());
        assert!(prose_plan(&"x".repeat(524289)).is_none());
        assert_eq!(
            prose_plan("OK"),
            Some(vec![Paragraph as u32, 0, 6, Text as u32, 0, 2])
        );
    }
}
