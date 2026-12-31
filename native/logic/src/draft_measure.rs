//! Incremental previews use the same measurement callback as a real send.
//! All state belongs to the caller. Do not retain a draft in Wasm or share
//! it between chat tabs. JS equality compares raw UTF-16, including lone halves.
use crate::obj;
use js_sys::{Function, JsString};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    type Size;
    #[wasm_bindgen(method, getter)]
    fn chars(this: &Size) -> f64;
    #[wasm_bindgen(method, getter)]
    fn bytes(this: &Size) -> f64;
    type Snapshot;
    #[wasm_bindgen(method, getter)]
    fn text(this: &Snapshot) -> JsString;
    #[wasm_bindgen(method, getter)]
    fn read(this: &Snapshot) -> u32;
    #[wasm_bindgen(method, getter, js_name = prefixChars)]
    fn prefix_chars(this: &Snapshot) -> f64;
    #[wasm_bindgen(method, getter, js_name = prefixBytes)]
    fn prefix_bytes(this: &Snapshot) -> f64;
}

// Keep a short mutable tail even at exact page boundaries. Backspace and
// replacement by a mobile keyboard should not invalidate the whole prefix.
fn boundary(length: u32) -> u32 {
    length.saturating_sub(256) / 512 * 512
}

fn size_of(measure: &Function, part: &JsString) -> Result<(f64, f64), JsValue> {
    let size: Size = measure.call1(&JsValue::UNDEFINED, part)?.unchecked_into();
    Ok((size.chars(), size.bytes()))
}

// A middle edit invalidates the append cursor. Find intact blocks from both
// ends, then subtract only the replaced interval from the last complete size.
// At most 64 block comparisons, without creating a persistent index.
fn replace_middle(
    previous: &Snapshot,
    text: &JsString,
    measure: &Function,
) -> Result<Option<(f64, f64)>, JsValue> {
    let old = previous.text();
    let (a, b) = (old.length(), text.length());
    let n = a.min(b);
    if n < 32_768 {
        return Ok(None);
    }
    let step = 4096.max(n.div_ceil(64));
    let mut head = 0;
    while head + step <= n && old.slice(head, head + step) == text.slice(head, head + step) {
        head += step;
    }
    let mut tail = 0;
    while head + tail + step <= n
        && old.slice(a - tail - step, a - tail) == text.slice(b - tail - step, b - tail)
    {
        tail += step;
    }
    if head + tail < n / 2 {
        return Ok(None);
    }
    // Never split a pair on either side of the edit. The moved unit is
    // identical in both strings, even for adjacent malformed surrogates.
    if head > 0 && (0xd800..=0xdbff).contains(&(text.char_code_at(head - 1) as u32)) {
        head -= 1;
    }
    if tail > 0 && (0xdc00..=0xdfff).contains(&(text.char_code_at(b - tail) as u32)) {
        tail -= 1;
    }
    let (removed, old_bytes) = size_of(measure, &old.slice(head, a - tail))?;
    let (added, new_bytes) = size_of(measure, &text.slice(head, b - tail))?;
    let saved: &Size = previous.unchecked_ref();
    Ok(Some((
        saved.chars() - removed + added,
        saved.bytes() - old_bytes + new_bytes,
    )))
}

#[wasm_bindgen]
pub fn draft_measure(
    text: &JsString,
    previous: &JsValue,
    measure: &Function,
) -> Result<JsValue, JsValue> {
    let length = text.length();
    let (mut read, mut chars, mut bytes) = (0, 0., 0.);
    let mut replacement = None;
    if previous.is_object() {
        let old: &Snapshot = previous.unchecked_ref();
        let end = old.read();
        // Include the next unit in the check. If two high surrogates were
        // adjacent at the cut, replacing the second can form a new pair.
        if end > 0 && end < length && text.slice(0, end + 1) == old.text().slice(0, end + 1) {
            (read, chars, bytes) = (end, old.prefix_chars(), old.prefix_bytes());
        } else {
            replacement = replace_middle(old, text, measure)?;
        }
    }
    let mut end = boundary(length);
    // Keep a possible pair together. The lookahead above covers malformed runs.
    if end > read && (0xd800..=0xdbff).contains(&(text.char_code_at(end - 1) as u32)) {
        end -= 1;
    }
    end = end.max(read);
    let (tail, extra) = size_of(measure, &text.slice(end, length))?;
    if let Some((total, total_bytes)) = replacement {
        chars = total - tail;
        bytes = total_bytes - extra;
    } else if end > read {
        let (more, extra) = size_of(measure, &text.slice(read, end))?;
        chars += more;
        bytes += extra;
    }
    Ok(obj(&[
        ("text", text.clone().into()),
        ("read", end.into()),
        ("prefixChars", chars.into()),
        ("prefixBytes", bytes.into()),
        ("chars", (chars + tail).into()),
        ("bytes", (bytes + extra).into()),
    ]))
}

#[cfg(test)]
mod tests {
    use super::boundary;

    #[test]
    fn leaves_editable_space_on_both_sides_of_page_boundaries() {
        assert_eq!(boundary(0), 0);
        for n in 4096..8192 {
            assert!((256..768).contains(&(n - boundary(n))));
            assert_eq!(boundary(n) % 512, 0);
        }
    }
}
