//! Estimate the offscreen space of an already validated history fragment.
//! No font measurement or DOM reads. Once visible the browser remembers
//! the actual size, including zoom, custom fonts and the current chat width.
use super::*;

// Tenths of a line at the two common reading widths. Derived from the
// visible leaves, not the Markdown source (links can contain long URLs).
#[derive(Default)]
struct Lines {
    wide: u32,
    narrow: u32,
}

impl Lines {
    fn add(&mut self, units: u32, scale: u32, inset: u32, gap: u32) {
        let width = units.max(1) * scale;
        self.wide += width.div_ceil((96 - inset) * 10) * scale + gap;
        self.narrow += width.div_ceil((42 - inset) * 10) * scale + gap;
    }
}

fn estimate(words: &[u32]) -> Option<Lines> {
    let mut lines = Lines::default();
    let mut start = 0;
    while start < words.len() {
        let kind = words[start];
        // Keep code readers, horizontally scrolling tables and headings
        // with browser-specific metrics in normal flow.
        if [Fence, Table, H5, H6].iter().any(|&tag| tag as u32 == kind) {
            return None;
        }
        let end = words[start + 2] as usize;
        let mut width = 0;
        let mut count = 0;
        for &[tag, from, to] in words[start + 3..end].as_chunks::<3>().0 {
            if tag == Item as u32 {
                if count > 0 {
                    lines.add(width, 10, 4, 2);
                    width = 0;
                }
                count += 1;
            } else if tag == Link as u32 {
                // The label and destination share one leaf. Bound the
                // contribution of the destination without re-encoding it.
                width += (to - from).min(20);
            } else if tag != Paragraph as u32 {
                width += to - from;
            }
        }
        let gap = u32::from(start != 0);
        if count > 0 {
            lines.add(width, 10, 4, 4 * gap);
        } else if kind == H1 as u32 || kind == H2 as u32 {
            lines.add(width, 14, 0, 7 * gap);
        } else if kind == H3 as u32 || kind == H4 as u32 {
            lines.add(width, 12, 0, 7 * gap);
        } else {
            lines.add(width, 10, 3 * u32::from(kind == Quote as u32), 5 * gap);
        }
        start = end;
    }
    Some(lines)
}

// The two trailing words are outside the node offsets. Zero keeps the
// fragment eager. A rejected parse still goes through the full GFM path.
#[wasm_bindgen]
pub fn page_plan(text: &str) -> Option<Vec<u32>> {
    let mut words = plan(text, true)?;
    let size = estimate(&words).unwrap_or_default();
    words.extend([size.wide, size.narrow]);
    Some(words)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sizes(text: &str) -> (u32, u32) {
        let words = page_plan(text).unwrap();
        let end = words.len() - 2;
        assert_eq!(words[..end], document_plan(text).unwrap());
        (words[end], words[end + 1])
    }

    #[test]
    fn dimensions_follow_lines_and_preserve_utf16_offsets() {
        assert_eq!(sizes(""), (0, 0));
        assert_eq!(sizes("## Texto"), (14, 14));
        assert_eq!(sizes("- **🚀**\n- B"), (22, 22));
        assert_eq!(sizes(&"x".repeat(90)), (10, 30));
        let mixed = sizes("# Teste\n\n> **Texto** e *outra* linha.\n\n1. A\n2. B");
        assert_eq!(mixed, (55, 55));
        let link = format!("[fonte](https://example.org/{})", "z".repeat(5000));
        assert_eq!(sizes(&link), (10, 10));
    }

    #[test]
    fn dynamic_content_keeps_its_original_renderer() {
        assert_eq!(sizes("Olhe\n\n~~~rs\nx\n~~~"), (0, 0));
        assert_eq!(sizes("|A|B|\n|---|---|\n|x|y|"), (0, 0));
        assert_eq!(sizes("###### Pequeno"), (0, 0));
        assert!(page_plan("[ref][1]\n\n[1]: /a").is_none());
    }
}
