//! Only rows after an already validated table header. Nothing here depends on
//! a previous Wasm call, so multiple replies can advance independently.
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
