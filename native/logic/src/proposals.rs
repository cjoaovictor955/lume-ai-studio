//! Scan fenced suggestions without duplicating the whole report into lines.
//! Return offsets into the original JS string, never an executable command.
use wasm_bindgen::prelude::*;

struct Fence {
    marker: u8,
    length: usize,
    proposal: bool,
    start: usize,
    bytes: usize,
}

/// Element zero signals omitted content. The remaining pairs are UTF-16
/// ranges. Only exact, top-level proposal fences qualify, even in examples.
#[wasm_bindgen]
pub fn proposal_ranges(text: &str) -> Vec<u32> {
    let mut out = vec![0];
    if text.len() > 3 * 256 * 1024 {
        return vec![1];
    }
    let mut fence: Option<Fence> = None;
    let mut units = 0;
    let mut blocks = 0;
    for raw in text.split_inclusive('\n') {
        let pos = units;
        units += raw.encode_utf16().count();
        if units > 256 * 1024 {
            return vec![1];
        }
        let content = raw.strip_suffix('\n').unwrap_or(raw);
        let line = content.strip_suffix('\r').unwrap_or(content);
        let body = line.trim_start_matches(' ');
        let indented = line.len() - body.len() > 3;
        if let Some(current) = &mut fence {
            let close = body.trim_end_matches([' ', '\t']);
            if !indented
                && close.len() >= current.length
                && close.bytes().all(|b| b == current.marker)
            {
                if current.proposal {
                    blocks += 1;
                    if blocks > 4 {
                        out[0] = 1;
                        break;
                    }
                    // Exclude the last newline, as in lines.join("\n").
                    if current.bytes.saturating_sub(1) > 32768 {
                        out[0] = 1;
                    } else {
                        out.extend([current.start as u32, pos as u32]);
                    }
                }
                fence = None;
            } else {
                current.bytes += line.len() + 1;
            }
            continue;
        }
        if indented || !(body.starts_with("```") || body.starts_with("~~~")) {
            continue;
        }
        let marker = body.as_bytes()[0];
        fence = Some(Fence {
            marker,
            length: body.bytes().take_while(|&b| b == marker).count(),
            proposal: line.trim_end_matches([' ', '\t']) == "```lume-action",
            start: units,
            bytes: 0,
        });
    }
    if fence.is_some_and(|f| f.proposal) {
        out[0] = 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_examples_stay_inert_and_unicode_offsets_roundtrip() {
        let example = "~~~~md\n    ~~~~\n```lume-action\n{}\n```\n~~~~";
        assert_eq!(proposal_ranges(example), [0]);
        let text = format!("{example}\n🦀\r\n```lume-action\r\nç🦀\r\n```");
        let ranges = proposal_ranges(&text);
        assert_eq!(ranges.len(), 3);
        let utf16: Vec<_> = text.encode_utf16().collect();
        assert_eq!(
            String::from_utf16(&utf16[ranges[1] as usize..ranges[2] as usize]).unwrap(),
            "ç🦀\r\n"
        );
    }

    #[test]
    fn an_incomplete_or_oversized_block_cannot_be_submitted() {
        assert_eq!(proposal_ranges("```lume-action\n{}"), [1]);
        let five = "```lume-action\n{}\n```\n".repeat(5);
        assert_eq!(proposal_ranges(&five).len(), 9);
        assert_eq!(proposal_ranges(&five)[0], 1);
        assert_eq!(
            proposal_ranges(&format!("```lume-action\n{}\n```", "é".repeat(16385))),
            [1]
        );
    }
}
