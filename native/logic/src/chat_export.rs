//! Keep message bodies as JS strings, including their original UTF-16 code
//! units. Both the download Blob and the Drive writer consume separate parts.
use crate::{get, obj};
use js_sys::{Array, JsString};
use wasm_bindgen::prelude::*;

fn page_range(count: u32, page: f64, size: u32) -> (u32, u32) {
    // Slice truncates each bound independently, after subtracting the page
    // size. Saturating casts also map negative values and NaN to zero.
    let end = f64::from(count) - page * f64::from(size);
    let start = end - f64::from(size);
    ((start as u32).min(count), (end as u32).min(count))
}

#[wasm_bindgen]
pub fn visible_turns(turns: &Array, page: f64, size: u32) -> Array {
    let (start, end) = page_range(turns.length(), page, size);
    turns.slice(start, end)
}

#[wasm_bindgen]
pub fn chat_export_file(id: &JsString, markdown: bool) -> Array {
    let (suffix, mime) = if markdown {
        (".md", "text/markdown")
    } else {
        (".txt", "text/plain;charset=utf-8")
    };
    let name = JsString::from("lume-")
        .concat(&id.slice(0, 8))
        .concat(&suffix.into());
    Array::of2(&name, &mime.into())
}

// Compile only the chosen fields. The host applies this bounded plan over
// the original strings without crossing the Wasm boundary for each part.
#[wasm_bindgen]
pub fn chat_export_plan(options: &JsValue, markdown: bool, labels: &JsValue) -> JsValue {
    let (prefix, suffix) = if markdown {
        ("## ", "\n\n")
    } else {
        ("", ": ")
    };
    let enabled = |key| get(options, key).is_truthy();
    let heading = |key| {
        JsString::from(prefix)
            .concat(&get(labels, key))
            .concat(&suffix.into())
            .into()
    };
    let selected = |key| {
        if enabled(key) {
            heading(key)
        } else {
            JsValue::UNDEFINED
        }
    };
    // Prompts and replies are single values. Group the optional fields so
    // the common two-message export needs no per-turn instruction dispatch.
    let fields = [
        "attachments",
        "thinking",
        "queries",
        "sources",
        "scripts",
        "outputs",
    ]
    .map(|key| (key, selected(key)));
    let extra = if fields.iter().any(|(_, label)| !label.is_undefined()) {
        obj(&fields)
    } else {
        JsValue::UNDEFINED
    };
    let generated = if get(&extra, "attachments").is_truthy() {
        heading("generated")
    } else {
        JsValue::UNDEFINED
    };
    let (replies, model) = if !enabled("replies") {
        (JsValue::UNDEFINED, JsValue::UNDEFINED)
    } else if markdown {
        (
            JsValue::UNDEFINED,
            obj(&[("prefix", prefix.into()), ("suffix", suffix.into())]),
        )
    } else {
        (heading("replies"), JsValue::UNDEFINED)
    };
    obj(&[
        ("system", selected("system")),
        ("prompts", selected("prompts")),
        ("extra", extra),
        ("replies", replies),
        ("model", model),
        ("generated", generated),
        ("separator", "\n\n".into()),
        ("sourceSeparator", " — ".into()),
    ])
}

#[cfg(test)]
mod tests {
    use super::page_range;

    #[test]
    fn pages_run_backwards_and_keep_the_oldest_partial_page() {
        assert_eq!(
            [0., 1., 2., 3.].map(|page| page_range(25, page, 12)),
            [(13, 25), (1, 13), (0, 1), (0, 0)]
        );
    }

    #[test]
    fn slice_bounds_handle_fractional_and_out_of_range_pages() {
        assert_eq!(page_range(25, 0.15, 12), (11, 23));
        assert_eq!(page_range(25, -0.5, 12), (19, 25));
        assert_eq!(page_range(25, f64::NAN, 12), (0, 0));
        assert_eq!(page_range(25, f64::INFINITY, 12), (0, 0));
    }
}
