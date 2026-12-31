//! Preview policy only. The Windows host still owns folder access and consent.
use crate::{get, obj, proposals::proposal_ranges};
use js_sys::{Array, JsString, Number, Object, RegExp};
use wasm_bindgen::prelude::*;

const MAX_UNITS: u32 = 256 * 1024;

#[wasm_bindgen]
extern "C" {
    // JSON.parse must see the original UTF-16 units, including lone surrogates.
    #[wasm_bindgen(js_namespace = JSON, js_name = parse, catch)]
    fn parse_json(text: &JsString) -> Result<JsValue, JsValue>;
}

thread_local! {
    static HIDDEN: RegExp = RegExp::new(
        r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\p{Cf}\p{Cs}]|\r(?!\n)", "u");
}

fn hidden(value: &JsString) -> bool {
    HIDDEN.with(|pattern| value.search(pattern) >= 0)
}

fn allowed_component(part: &str) -> bool {
    if part.is_empty()
        || part.starts_with('.')
        || part.ends_with('.')
        || part.trim() != part
        || part.contains([
            '<', '>', ':', '"', '\\', '|', '?', '*', '~', '\r', '\n', '\t',
        ])
    {
        return false;
    }
    let stem = part
        .split_once('.')
        .map_or(part, |(stem, _)| stem)
        .trim_end_matches(' ')
        .to_ascii_lowercase();
    if matches!(
        stem.as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "conin$"
            | "conout$"
            | "node_modules"
            | "credentials"
            | "secrets"
            | "desktop"
            | "autorun"
    ) {
        return false;
    }
    !stem
        .strip_prefix("com")
        .or_else(|| stem.strip_prefix("lpt"))
        .is_some_and(|n| {
            matches!(
                n,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
}

fn lines(text: &JsString) -> u32 {
    if text.length() == 0 {
        0
    } else {
        text.split("\n").length()
    }
}

// The field count also bounds the number of delimiters in a proposal block.
fn action_fields(value: &JsValue, commands: &Object) -> Option<u32> {
    if !value.is_object() || Array::is_array(value) {
        return None;
    }
    let size = Object::keys(value.unchecked_ref::<Object>()).length();
    let op = get(value, "op");
    if op == "run" {
        let profile = get(value, "profile");
        return (size == 2 && profile.is_string() && Object::has_own(commands, &profile))
            .then_some(size);
    }
    let replace = op == "replace";
    if (!replace && op != "create") || size != if replace { 4 } else { 3 } {
        return None;
    }
    let path = get(value, "path").dyn_into::<JsString>().ok()?;
    if path.length() > 220 || hidden(&path) {
        return None;
    }
    let path = path.as_string()?;
    if !path
        .split('/')
        .enumerate()
        .all(|(index, part)| index < 32 && allowed_component(part))
    {
        return None;
    }
    let after = get(value, "after").dyn_into::<JsString>().ok()?;
    let before = if replace {
        let before = get(value, "before").dyn_into::<JsString>().ok()?;
        if before.length() == 0 || before == after {
            return None;
        }
        before
    } else {
        JsString::from("")
    };
    (before.length().saturating_add(after.length()) <= 1800
        && !hidden(&before)
        && !hidden(&after)
        && lines(&before) + lines(&after) <= 28)
        .then_some(size)
}

#[wasm_bindgen]
pub fn valid_project_action(value: &JsValue, commands: &Object) -> bool {
    action_fields(value, commands).is_some()
}

// For valid JSON with string keys and values each field has four unescaped
// quotes. JSON.parse silently keeps only the last occurrence of a key.
fn unique_fields(block: &str, fields: u32) -> bool {
    let mut bytes = block.bytes();
    let mut quotes = 0;
    while let Some(byte) = bytes.next() {
        match byte {
            b'\\' => {
                bytes.next();
            }
            b'"' => quotes += 1,
            _ => (),
        }
    }
    quotes == 4 * fields
}

fn proposal(block: &JsString, commands: &Object) -> Option<JsValue> {
    let action = parse_json(block).ok()?;
    let fields = action_fields(&action, commands)?;
    unique_fields(&block.as_string()?, fields).then_some(action)
}

fn proposals(text: &JsString, actions: &Array, commands: &Object, remaining: u32) -> bool {
    if !text.includes("```lume-action", 0) {
        return false;
    }
    if remaining == 0 || text.length() > MAX_UNITS {
        return true;
    }
    // Compute offsets on the UTF-8 copy only. Slice the original JS string
    // so a lone surrogate cannot turn into an accepted replacement character.
    let ranges = proposal_ranges(&String::from(text));
    let mut omitted = ranges[0] != 0;
    for range in ranges[1..].as_chunks::<2>().0 {
        if actions.length() >= remaining {
            return true;
        }
        let block = text.slice(range[0], range[1]).replace_all("\r\n", "\n");
        if let Some(action) = proposal(&block, commands) {
            actions.push(&action);
        } else {
            omitted = true;
        }
    }
    omitted
}

#[wasm_bindgen]
pub fn project_proposals(rows: &Array, commands: &Object) -> Array {
    let result = Array::new_with_length(rows.length());
    let mut remaining = 12;
    for (index, row) in rows.iter().enumerate() {
        if get(&row, "status") != "done" {
            continue;
        }
        let Ok(text) = get(&row, "text").dyn_into::<JsString>() else {
            continue;
        };
        let actions = Array::new();
        let omitted = proposals(&text, &actions, commands, remaining);
        remaining -= actions.length();
        result.set(
            index as u32,
            obj(&[
                ("text", text.into()),
                ("actions", actions.into()),
                ("omitted", omitted.into()),
            ]),
        );
    }
    result
}

#[wasm_bindgen]
pub fn decode_project_reply(request: &JsValue, raw: &JsString) -> Option<JsValue> {
    if raw.length() > MAX_UNITS {
        return None;
    }
    let reply = parse_json(raw).ok()?;
    let ok = get(&reply, "ok").as_bool()?;
    let error = get(&reply, "error");
    if !ok && error.is_string() {
        return Some(obj(&[("ok", false.into()), ("error", error)]));
    }
    if request == "pick" {
        let folder = get(&reply, "folder").dyn_into::<JsString>().ok()?;
        return (ok && folder.trim().length() > 0 && !hidden(&folder))
            .then(|| obj(&[("ok", true.into()), ("folder", folder.into())]));
    }
    if request.is_string() {
        return ok.then(|| obj(&[("ok", true.into())]));
    }
    let message = get(&reply, "message");
    let output = get(&reply, "output");
    let backup = get(&reply, "backup");
    let exit = get(&reply, "exitCode");
    let truncated = get(&reply, "truncated");
    if !message.is_string()
        || (!output.is_undefined() && !output.is_string())
        || (!backup.is_undefined() && !backup.is_string())
        || (!exit.is_undefined() && !Number::is_safe_integer(&exit))
        || (!truncated.is_undefined() && truncated.as_bool().is_none())
    {
        return None;
    }
    Some(obj(&[
        ("ok", ok.into()),
        ("message", message),
        ("output", output),
        ("exitCode", exit),
        ("backup", backup),
        ("truncated", truncated),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reserved_device_stems_require_an_exact_match() {
        for part in ["a.rs", "auxiliary", "COM10.txt", "nome.ação", "a.con"] {
            assert!(allowed_component(part), "{part}");
        }
        for part in [
            "",
            ".x",
            "a.",
            "x ",
            "CoM¹  .ts",
            "lpt0",
            "conout$",
            "Secrets.md",
            "a\\b",
        ] {
            assert!(!allowed_component(part), "{part}");
        }
    }

    #[test]
    fn escaped_delimiters_are_content_but_repeated_names_are_fields() {
        assert!(unique_fields(
            r#"{"op":"create","path":"a","after":"\\"}"#,
            3
        ));
        assert!(unique_fields(
            r#"{"op":"create","path":"a","after":"\"a\""}"#,
            3
        ));
        assert!(!unique_fields(
            r#"{"op":"run","profile":"x","pr\u006ffile":"y"}"#,
            2
        ));
    }
}
