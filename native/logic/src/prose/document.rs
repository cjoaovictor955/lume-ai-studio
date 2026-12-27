//! Strict subset for self-contained, completed messages. Separators must be
//! literal ASCII. Escapes, nested blocks and extensions fall back to GFM.
use super::*;

// Only restart on an unindented top-level block after a blank line. Do not
// split before a list marker: it may extend a loose list in the prefix.
// Check the entire prefix as well (references, fences, HTML, nested syntax).
const PAGE: usize = 8192;

fn restart(next: &[u8], minimum: usize) -> Option<usize> {
    if next.first() == Some(&b'#') {
        let level = next.iter().take(7).take_while(|&&b| b == b'#').count();
        if level <= 6 && next.get(level) == Some(&b' ') && next.len() > level + 1 {
            return Some(minimum);
        }
    } else if next.first().is_some_and(u8::is_ascii_alphabetic) || next.starts_with(b"> ") {
        return Some(minimum.max(PAGE));
    }
    None
}

#[wasm_bindgen]
pub fn document_boundaries(text: &str, minimum: u32) -> Vec<u32> {
    let mut cuts = Vec::new();
    if text.len() > 524_288 {
        return cuts;
    }
    let minimum = minimum.max(512) as usize;
    let mut start = 0;
    let mut offset = 0;
    for (end, _) in text.match_indices("\n\n") {
        if end - start < minimum {
            continue;
        }
        let Some(target) = restart(&text.as_bytes()[end + 2..], minimum) else {
            continue;
        };
        if end - start < target {
            continue;
        }
        let prefix = &text[start..end];
        let units = prefix.encode_utf16().count();
        if units < target {
            continue;
        }
        if !plan(prefix, true).is_some_and(|words| !words.is_empty()) {
            break;
        }
        offset += units as u32 + 2;
        cuts.push(offset);
        start = end + 2;
    }
    cuts
}

fn simple_url_part(part: &str) -> bool {
    !part.is_empty()
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b))
}

impl Plan {
    // The JS view slices this one leaf into label and URL at the unique "](".
    pub(super) fn link<'a>(&mut self, source: &'a str) -> Option<&'a str> {
        let (label, rest) = source.strip_prefix('[')?.split_once("](")?;
        let (url, tail) = rest.split_once(')')?;
        let value = url
            .strip_prefix("https://")
            .or_else(|| url.strip_prefix("http://"))?;
        // Only literal key=value pairs. In particular, GFM may decode an
        // entity after '&', so leave semicolons and numeric references to it.
        let path = if let Some((path, query)) = value.split_once('?') {
            for pair in query.split('&') {
                let (key, value) = pair.split_once('=')?;
                if !simple_url_part(key) || !simple_url_part(value) {
                    return None;
                }
            }
            path
        } else {
            value
        };
        if label.is_empty()
            || !literal(label)
            || label.contains(['*', '`', '\n'])
            || !path.starts_with(|c: char| c.is_ascii_alphanumeric())
            || !simple_url_part(path)
        {
            return None;
        }
        self.offset += 1;
        self.leaf(Link, &source[1..source.len() - tail.len() - 1])?;
        self.offset += 1;
        Some(tail)
    }

    pub(super) fn quote(&mut self, body: &str) -> Option<()> {
        if body.contains('\n') || !plain_line(body) {
            return None;
        }
        let quote = self.begin(Quote);
        let paragraph = self.begin(Paragraph);
        self.offset += 2;
        self.inline(body)?;
        self.end(paragraph);
        self.end(quote);
        Some(())
    }

    // Only exact, unindented fences without info attributes or blank lines.
    // A single leaf contains the language, LF and nonempty body including LF.
    pub(super) fn fence(&mut self, block: &str) -> Option<()> {
        let marker = block.get(..3)?;
        let payload = block[3..].strip_suffix(marker)?;
        let (language, body) = payload.split_once('\n')?;
        if language.len() > 40
            || !language
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_+-".contains(&b))
            || !body.ends_with('\n')
            || body.contains(marker)
        {
            return None;
        }
        self.offset += 3;
        self.leaf(Fence, payload)?;
        self.offset += 3;
        Some(())
    }

    pub(super) fn table(&mut self, block: &str) -> Option<()> {
        let mut lines = block.split('\n');
        let headers = lines.next()?;
        let separators = lines.next()?;
        let mut alignments = Vec::new();
        for cell in cells(separators)? {
            if alignments.len() >= 64 {
                return None;
            }
            let align = match cell.trim_matches(' ') {
                "---" => 0,
                ":---" => 1,
                ":---:" => 2,
                "---:" => 3,
                _ => return None,
            };
            alignments.push(align);
        }
        let table = self.begin(Table);
        let head = self.begin(Head);
        self.row(headers, HeadingCell, &alignments)?;
        self.end(head);
        // Width is exact because only ASCII separators were accepted.
        self.offset += 1 + separators.len() as u32;
        let mut body = None;
        for line in lines {
            body.get_or_insert_with(|| self.begin(Body));
            self.offset += 1;
            self.row(line, Cell, &alignments)?;
        }
        if let Some(at) = body {
            self.end(at);
        }
        self.end(table);
        Some(())
    }

    fn row(&mut self, line: &str, tag: Prose, alignments: &[u32]) -> Option<()> {
        let mut columns = cells(line)?;
        self.offset += 1;
        let row = self.begin(Row);
        for &align in alignments {
            let column = columns.next()?;
            let value = column.trim_matches(' ');
            if value.is_empty() || column.contains('\\') {
                return None;
            }
            let start = column.len() - column.trim_start_matches(' ').len();
            let end = column.len() - column.trim_end_matches(' ').len();
            self.offset += start as u32;
            let at = self.begin(tag);
            self.words[at - 1] = align;
            self.inline(value)?;
            self.end(at);
            self.offset += end as u32 + 1;
        }
        if columns.next().is_some() {
            return None;
        }
        self.end(row);
        Some(())
    }
}

fn cells(line: &str) -> Option<impl Iterator<Item = &str>> {
    Some(line.strip_prefix('|')?.strip_suffix('|')?.split('|'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_validate_utf16_and_container_boundaries() {
        let first = format!("> {}", "🚀".repeat(PAGE / 2));
        let second = format!("- {}", "é".repeat(PAGE));
        let text = format!("{first}\n\n{second}\n\nNext\n\n> More");
        assert_eq!(document_boundaries(&text, 1800), [2 * PAGE as u32 + 8]);
        for suffix in ["- more", "  nested", "1. item", "\ttext", "###bad"] {
            assert!(document_boundaries(&format!("{second}\n\n{suffix}"), 1800).is_empty());
        }
        for prefix in ["~~~ts\n", "<div>\n", "[x][id]\n", "> [ref]\n"] {
            assert!(document_boundaries(&format!("{prefix}{first}\n\n> next"), 1800).is_empty());
        }
        let shorter = format!("> {}\n\nParagraph", "🚀".repeat(PAGE / 2 - 2));
        assert!(document_boundaries(&shorter, 1800).is_empty());
    }
}
