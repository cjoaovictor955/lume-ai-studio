//! Resumable plans. Nothing depends on a previous Wasm call, so multiple
//! replies can advance independently.
use super::*;

#[wasm_bindgen]
pub fn stream_table_rows(text: &str, alignments: &[u32]) -> Option<Vec<u32>> {
    if text.len() > 524_288
        || text.contains(['\t', '\r', '\0', '\u{feff}', '\\'])
        || !(1..=64).contains(&alignments.len())
        || alignments.iter().any(|&align| align > 3)
    {
        return None;
    }
    // Keep interactive links in the GFM tree throughout their lifetime:
    // switching a focused anchor between renderers would drop focus.
    let mut out = Plan::default();
    for line in text.lines() {
        // A leading pipe rules out a new block. GFM pads short rows to
        // header width, even when only the very first pipe has arrived.
        let mut fields = line.strip_prefix('|')?.split('|');
        let row = out.begin(Row);
        out.offset += 1;
        for &alignment in alignments {
            if out.words.len() >= MAX_RECORDS * 3 {
                return None;
            }
            let cell = out.begin(Cell);
            out.words[cell - 1] = alignment;
            if let Some(field) = fields.next() {
                let next = out.offset + field.encode_utf16().count() as u32 + 1;
                let value = field.trim_start_matches(' ');
                out.offset += (field.len() - value.len()) as u32;
                out.inline(value.trim_end_matches(' '))?;
                out.offset = next; // pipe or LF
            }
            out.end(cell);
        }
        // Accept the optional trailing delimiter but leave extra cells
        // (and any syntax they might contain) to the complete renderer.
        if let Some(extra) = fields.next() {
            if !extra.trim_matches(' ').is_empty() || fields.next().is_some() {
                return None;
            }
            out.offset += extra.len() as u32 + 1;
        }
        out.end(row);
    }
    Some(out.words)
}

// One tight list or a series of single-line blockquotes. Only the caller
// knows whether a previous, sealed prefix still matches the current text.
// The trailer contains the marker, reusable UTF-16 units and reusable words.
#[wasm_bindgen]
pub fn stream_items(text: &str, previous: u8) -> Option<Vec<u32>> {
    if text.len() > 524_288 || text.contains(['\t', '\r', '\0', '\u{feff}']) {
        return None;
    }
    let symbol = if previous != 0 {
        previous
    } else if text.starts_with('>') {
        b'>'
    } else {
        let first = text.lines().next()?;
        let symbol = marker(first)?.0 as u8;
        if matches!(symbol, b'.' | b')')
            && (!first.starts_with('1') || first.as_bytes().get(1) != Some(&symbol))
        {
            return None;
        }
        symbol
    };
    let quote = symbol == b'>';
    let separator = if quote { "\n\n" } else { "\n" };
    let mut out = Plan::default();
    let (mut units, mut words) = (0, 0);
    for part in text.split_inclusive(separator) {
        if out.words.len() >= MAX_RECORDS * 3 {
            return None;
        }
        let sealed = part.ends_with(separator);
        // A lone LF after a quote has not sealed it yet.
        let line = part
            .strip_suffix(separator)
            .unwrap_or_else(|| part.strip_suffix('\n').unwrap_or(part));
        if line.contains('\n') {
            return None;
        }
        let prefix = if quote {
            if line != ">" && !line.starts_with("> ") {
                return None;
            }
            2
        } else {
            let (token, len) = marker(line)?;
            if token as u8 != symbol {
                return None;
            }
            len
        };
        // A bare marker renders an empty item even before its space arrives.
        let prefix = prefix.min(line.len());
        let tail = &line[prefix..];
        let body = tail.trim_end_matches(' ');
        if !body.is_empty() && !plain_line(body) {
            return None;
        }
        let item = out.begin(if quote { Quote } else { Item });
        out.offset += prefix as u32;
        if !body.is_empty() {
            let paragraph = quote.then(|| out.begin(Paragraph));
            out.inline(body)?;
            if let Some(at) = paragraph {
                out.end(at);
            }
        }
        out.end(item);
        if sealed {
            out.offset += (tail.len() - body.len() + separator.len()) as u32;
            units = out.offset;
            words = out.words.len() as u32;
        }
    }
    out.words.extend([symbol as u32, units, words]);
    Some(out.words)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stream_items_resume_after_complete_utf16_separators_only() {
        let plan = stream_items("> 🦀\n\n> 日本\n", 0).unwrap();
        assert_eq!(&plan[6..9], &[Text as u32, 2, 4]);
        assert_eq!(&plan[15..18], &[Text as u32, 8, 10]);
        assert_eq!(&plan[18..], &[b'>' as u32, 6, 9]);
        let plan = stream_items("10. 😀 \n11. ", b'.').unwrap();
        assert_eq!(&plan[3..6], &[Text as u32, 4, 6]);
        assert_eq!(&plan[9..], &[b'.' as u32, 8, 6]);
        let plan = stream_items("- x\n- y\n", 0).unwrap();
        assert_eq!(&plan[12..], &[b'-' as u32, 8, 12]);
    }

    #[test]
    fn stream_items_reject_context_changes_and_bound_growth() {
        for text in [
            "2. a",
            "1. a\n2) b",
            "- a\n\n- b",
            "- a\n  - b",
            "- [x] task",
            "> a\n> b",
            "> a\n\n> [x][ref]",
            "> # h",
            "- a\r\n- b",
            "- <b>",
            "- a\n* b",
            "-  literal",
            "- **x",
            "- ~~~",
            "- > x",
            "- [a](https://example.org)",
        ] {
            assert_eq!(stream_items(text, 0), None, "{text:?}");
        }
        assert_eq!(stream_items("2. x", b')'), None);
        assert_eq!(stream_items(&"-\n".repeat(MAX_RECORDS + 1), 0), None);
    }
}
