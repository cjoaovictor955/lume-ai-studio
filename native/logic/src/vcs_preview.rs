//! VCS trials and portable blueprints. Keep user text as JS strings, including
//! lone UTF-16 surrogates, and share model capabilities with the chat catalog.
use crate::{arr, call, context_plan::context_reserve, err, get, obj, put};
use js_sys::{Array, JsString, Number, Object, RegExp};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn vcs_append_guide(system: &JsString, fields: &JsValue, labels: &JsValue) -> JsString {
    let parts = Array::new();
    if system.length() != 0 {
        parts.push(system);
    }
    for key in ["role", "task", "context", "format"] {
        let value = get(fields, key);
        if value.is_string() && value.unchecked_ref::<JsString>().trim().length() != 0 {
            parts.push(&Array::of2(&get(labels, key), &value).join("\n"));
        }
    }
    parts.join("\n\n")
}

// Compare disjoint prefixes in the JS engine instead of crossing the Wasm
// boundary twice per code unit. Never decode an unequal substring as UTF-8.
fn common_offset(
    mut end: u32,
    equal: impl Fn(u32, u32) -> bool,
    splits_pair: impl Fn(u32) -> bool,
) -> u32 {
    let mut start = 0;
    while start < end {
        let mid = start + (end - start).div_ceil(2);
        if equal(start, mid) {
            start = mid;
        } else {
            end = mid - 1;
        }
    }
    if start > 0 && splits_pair(start) {
        start - 1
    } else {
        start
    }
}

fn splits(text: &JsString, at: u32) -> bool {
    (0xd800..=0xdbff).contains(&(text.char_code_at(at - 1) as u16))
        && (0xdc00..=0xdfff).contains(&(text.char_code_at(at) as u16))
}

// Converting a lone surrogate to U+FFFD keeps its width of one code point.
// Only convert matching text in bounded blocks, never the original excerpts.
fn advance(line: &mut u32, column: &mut u32, block: &str) {
    if let Some((_, tail)) = block.rsplit_once('\n') {
        *line += block.bytes().filter(|&c| c == b'\n').count() as u32;
        *column = 1 + tail.chars().count() as u32;
    } else {
        *column += block.chars().count() as u32;
    }
}

#[wasm_bindgen]
pub fn vcs_difference(actual: &JsString, expected: &JsString, excerpts: bool) -> JsValue {
    if actual == expected {
        return JsValue::UNDEFINED;
    }
    let cr = RegExp::new(r"\r\n?", "g");
    let a = actual.replace_by_pattern(&cr, "\n");
    let b = expected.replace_by_pattern(&cr, "\n");
    if a == b {
        return JsValue::UNDEFINED;
    }
    let offset = common_offset(
        a.length().min(b.length()),
        |lo, hi| a.slice(lo, hi) == b.slice(lo, hi),
        |at| splits(&a, at) || splits(&b, at),
    );
    let (mut line, mut column, mut start) = (1, 1, 0u32);
    while start < offset {
        let mut end = start.saturating_add(32768).min(offset);
        if end < offset && splits(&a, end) {
            end -= 1;
        }
        advance(&mut line, &mut column, &String::from(a.slice(start, end)));
        start = end;
    }
    let position = obj(&[("line", line.into()), ("column", column.into())]);
    if excerpts {
        let start = offset.saturating_sub(32);
        let prefix = a
            .slice(start, offset)
            .replace_by_pattern(&RegExp::new(r"^[\uDC00-\uDFFF]", ""), "");
        let prefix = if start > 0 {
            JsString::from("…").concat(&prefix)
        } else {
            prefix
        };
        let high = RegExp::new(r"[\uD800-\uDBFF]$", "");
        for (name, text) in [("actual", a), ("expected", b)] {
            let len = text
                .code_point_at(offset)
                .as_f64()
                .map_or(0, |c| if c > 65535. { 2 } else { 1 });
            let end = offset + len + 40;
            let mut suffix = text.slice(offset + len, end).replace_by_pattern(&high, "");
            if end < text.length() {
                suffix = suffix.concat(&"…".into());
            }
            put(
                &position,
                name,
                obj(&[
                    ("prefix", prefix.clone().into()),
                    ("char", text.slice(offset, offset + len).into()),
                    ("suffix", suffix.into()),
                ]),
            );
        }
    }
    position
}

fn valid_sampling(
    settings: &JsValue,
    limits: &JsValue,
    field: &str,
    capability: &str,
    max: f64,
) -> bool {
    let value = get(settings, field);
    value.is_undefined()
        || (get(limits, capability).is_truthy()
            && value
                .as_f64()
                .is_some_and(|x| x <= max && (x > 0. || (x == 0. && field == "temperature"))))
}

#[wasm_bindgen]
pub fn vcs_preview_plan(
    settings: &JsValue,
    access: &JsValue,
    text: &JsString,
    model: &JsValue,
    tokens: f64,
    catalog: &JsValue,
    errors: &JsValue,
) -> Result<JsValue, JsValue> {
    let system = get(settings, "system");
    let input = tokens + if system.is_truthy() { 8. } else { 4. };
    let blocked = |key| Ok(obj(&[("input", input.into()), ("error", get(errors, key))]));
    let provider = get(model, "provider");
    if !model.is_truthy()
        || provider != get(settings, "provider")
        || get(model, "unavailable").is_truthy()
        || get(model, "picture").is_truthy()
        || get(settings, "picture").is_truthy()
    {
        return blocked("model");
    }
    if provider != "studio" && !get(access, &provider.as_string().unwrap_or_default()).is_truthy() {
        return blocked("key");
    }
    let effort = get(settings, "effort");
    let limits = call(catalog, "sampling", &[model, &effort])?;
    let max = get(model, "maxOutput").as_f64().unwrap_or_default();
    let requested = get(settings, "maxTokens");
    let cache = get(settings, "promptCache");
    if !arr(model, "efforts").includes(&effort, 0)
        || (!requested.is_undefined()
            && (!Number::is_safe_integer(&requested)
                || !requested
                    .as_f64()
                    .is_some_and(|n| (16.0..=max).contains(&n))))
        || !valid_sampling(settings, &limits, "temperature", "adjustable", 2.)
        || !valid_sampling(settings, &limits, "topP", "topP", 1.)
        || (!cache.is_undefined()
            && (provider == "gemini"
                || !call(catalog, "validPromptCache", &[model, &cache])?.is_truthy()))
        || !valid_sampling(settings, &limits, "repetition", "repetition", 2.)
    {
        return blocked("parameters");
    }
    let reserve = context_reserve(requested.as_f64(), provider == "anthropic", max);
    if input + reserve.max(1.) > get(model, "context").as_f64().unwrap_or_default() {
        return blocked("context");
    }
    let plan = obj(&[("input", input.into())]);
    if text.trim().length() == 0 {
        return Ok(plan);
    }

    // Never forward capabilities, history, attachments or arbitrary imported fields.
    let request = obj(&[
        ("model", get(model, "id")),
        ("provider", provider),
        ("system", system),
        ("effort", effort),
        ("maxTokens", requested),
        ("temperature", get(settings, "temperature")),
        ("topP", get(settings, "topP")),
        ("repetition", get(settings, "repetition")),
    ]);
    if cache.is_truthy() {
        put(&request, "promptCache", cache);
    }
    if get(settings, "pro") == JsValue::TRUE && call(catalog, "supportsPro", &[model])?.is_truthy()
    {
        put(&request, "pro", true);
    }
    for flag in ["web", "image", "code"] {
        put(&request, flag, false);
    }
    let message = obj(&[("role", "user".into()), ("text", text.clone().into())]);
    put(&request, "messages", Array::of1(&message));
    put(&plan, "request", request);
    Ok(plan)
}

#[wasm_bindgen]
pub fn vcs_preview_stats(
    usage: &JsValue,
    total: &JsValue,
    cost: &JsString,
    incomplete: bool,
    unavailable: bool,
) -> JsValue {
    let partial =
        get(usage, "partial").is_truthy() || (get(total, "priced").is_truthy() && incomplete);
    let missing =
        unavailable && get(total, "reportedCount").as_f64() < get(total, "requests").as_f64();
    obj(&[
        ("tokens", get(usage, "total")),
        ("cost", cost.clone().into()),
        ("partial", partial.into()),
        ("unknownCache", get(total, "unknownCache")),
        ("ratesUnavailable", missing.into()),
    ])
}

#[wasm_bindgen]
pub fn vcs_preview_event(kind: &str, text_only_error: &JsValue) -> Result<JsValue, JsValue> {
    match kind {
        "invoke" | "image" | "code" => Err(err(&text_only_error.as_string().unwrap_or_default())),
        "done" => Ok("finish".into()),
        "text" => Ok("text".into()),
        "summary" | "status" => Ok("update".into()),
        _ => Ok(JsValue::UNDEFINED),
    }
}

#[wasm_bindgen]
pub fn vcs_finish_preview(
    answer: &JsValue,
    finished_at: f64,
    empty_error: &str,
) -> Result<JsValue, JsValue> {
    if get(answer, "text")
        .unchecked_ref::<JsString>()
        .trim()
        .length()
        == 0
    {
        return Err(err(empty_error));
    }
    let result = crate::assign(answer);
    put(&result, "finishedAt", finished_at);
    let warning = arr(answer, "warnings").join("\n");
    put(
        &result,
        "warning",
        if warning.length() == 0 {
            JsValue::UNDEFINED
        } else {
            warning.into()
        },
    );
    Ok(result)
}

// Only a public catalog label may travel with the VCS. Custom provider IDs,
// local aliases and connection details are deliberately absent from this schema.
fn label(models: &Array, key: &str, value: &JsValue) -> JsValue {
    models
        .iter()
        .find(|m| get(m, key) == *value)
        .map_or(JsValue::UNDEFINED, |m| get(&m, "label"))
}

#[wasm_bindgen]
pub fn vcs_blueprint(agent: &JsValue, models: &Array) -> JsValue {
    let settings = get(agent, "settings");
    let description = get(agent, "description");
    let starters = get(agent, "starters");
    obj(&[
        ("name", get(agent, "name")),
        (
            "description",
            if description.is_undefined() {
                "".into()
            } else {
                description
            },
        ),
        (
            "starters",
            if starters.is_undefined() {
                Array::new()
            } else {
                Array::from(&starters)
            }
            .into(),
        ),
        ("system", get(&settings, "system")),
        (
            "suggestedModel",
            label(models, "id", &get(&settings, "model")),
        ),
    ])
}

#[wasm_bindgen]
pub fn vcs_fields(value: &JsValue) -> JsValue {
    obj(&[
        ("name", get(value, "name")),
        ("description", get(value, "description")),
        ("starters", Array::from(&get(value, "starters")).into()),
        ("system", get(value, "system")),
    ])
}

const FORMAT: &str = "lume-vcs";
const VERSION: u32 = 1;

#[wasm_bindgen]
pub fn vcs_validate_blueprint(value: &JsValue, models: &Array) -> Result<JsValue, JsValue> {
    const ALLOWED: [&str; 7] = [
        "format",
        "version",
        "name",
        "description",
        "starters",
        "system",
        "suggestedModel",
    ];
    if !value.is_object()
        || Array::is_array(value)
        || Object::keys(value.unchecked_ref::<Object>())
            .iter()
            .any(|key| !ALLOWED.iter().any(|k| key == *k))
        || get(value, "format") != FORMAT
        || get(value, "version").as_f64() != Some(f64::from(VERSION))
    {
        return Err(err("invalid"));
    }
    let starters = get(value, "starters");
    let starters = if starters.is_undefined() {
        Array::new()
    } else {
        starters.dyn_into::<Array>().map_err(|_| err("invalid"))?
    };
    let invalid = RegExp::new(
        r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]",
        "",
    );
    // Catch common accidental pastes. Free text still needs human review.
    let credential = RegExp::new(
        r#"(?:\b(?:sk-|gsk_|AIza|ya29\.)[\w.-]{16,}|\bBearer\s+[\w+./=-]{12,}|(?:api[_-]?key|access_token|client_secret)["']?\s*[:=]\s*["']?[\w+./=-]{8,}|-----BEGIN (?:\w+ )?PRIVATE KEY-----|https?:\/\/[^\s/:@]+:[^\s/@]+@)"#,
        "i",
    );
    let checked = |field: JsValue| -> Result<JsString, JsValue> {
        if !field.is_string() {
            return Err(err("invalid"));
        }
        let text = field.unchecked_into::<JsString>();
        if text.search(&invalid) >= 0 {
            return Err(err("invalid"));
        }
        if text.search(&credential) >= 0 {
            return Err(err("credential"));
        }
        Ok(text)
    };
    let name = checked(get(value, "name"))?;
    let description = checked(get(value, "description"))?;
    let system = checked(get(value, "system"))?;
    let newline = RegExp::new(r"[\r\n]", "");
    if name.trim().length() == 0 || name.search(&newline) >= 0 || description.search(&newline) >= 0
    {
        return Err(err("invalid"));
    }
    let hint = get(value, "suggestedModel");
    if !hint.is_undefined() {
        let text = checked(hint.clone())?;
        if text.length() > 256 || text.search(&RegExp::new(r"[/:@\r\n]", "")) >= 0 {
            return Err(err("invalid"));
        }
    }
    // Iterate lazily so the button limit also bounds retained matches.
    let nonempty = RegExp::new(r"[^\r\n]+", "g");
    let lines = Array::new();
    for field in starters.iter() {
        for entry in checked(field)?.match_all(&nonempty) {
            let line = entry?
                .unchecked_into::<Array>()
                .get(0)
                .unchecked_into::<JsString>();
            if line.trim().length() == 0 {
                continue;
            }
            if lines.length() >= 4096 {
                return Err(err("starters"));
            }
            lines.push(&line);
        }
    }
    Ok(obj(&[
        ("name", name.into()),
        ("description", description.into()),
        ("system", system.into()),
        ("starters", lines.into()),
        ("suggestedModel", label(models, "label", &hint)),
    ]))
}

#[wasm_bindgen]
pub fn vcs_export_blueprint(value: &JsValue, models: &Array) -> Result<JsValue, JsValue> {
    let fields = vcs_fields(value);
    put(&fields, "format", FORMAT);
    put(&fields, "version", VERSION);
    put(&fields, "suggestedModel", get(value, "suggestedModel"));
    let data = vcs_validate_blueprint(&fields, models)?;
    let out = obj(&[("format", FORMAT.into()), ("version", VERSION.into())]);
    Ok(Object::assign(
        out.unchecked_ref::<Object>(),
        data.unchecked_ref::<Object>(),
    )
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn difference(a: &[u16], b: &[u16]) -> Option<(u32, u32, u32)> {
        if a == b {
            return None;
        }
        let offset = common_offset(
            a.len().min(b.len()) as u32,
            |lo, hi| a[lo as usize..hi as usize] == b[lo as usize..hi as usize],
            |pos| {
                [a, b].iter().any(|s| {
                    let i = pos as usize;
                    (0xd800..=0xdbff).contains(&s[i - 1])
                        && s.get(i).is_some_and(|v| (0xdc00..=0xdfff).contains(v))
                })
            },
        );
        let (mut line, mut column) = (1, 1);
        advance(
            &mut line,
            &mut column,
            &String::from_utf16_lossy(&a[..offset as usize]),
        );
        Some((line, column, offset))
    }

    #[test]
    fn difference_counts_code_points_but_excerpts_use_utf16_offsets() {
        let a: Vec<_> = "x\n🎯a".encode_utf16().collect();
        let b: Vec<_> = "x\n🎯b".encode_utf16().collect();
        assert_eq!(difference(&a, &b), Some((2, 2, 4)));
    }

    #[test]
    fn difference_preserves_unpaired_surrogates_and_prefixes() {
        assert_eq!(difference(&[0xd801], &[0xd800]), Some((1, 1, 0)));
        assert_eq!(difference(&[0xd801], &[0xd801]), None);
        assert_eq!(difference(&[65], &[65, 66]), Some((1, 2, 1)));
        assert_eq!(difference(&[65, 66], &[65]), Some((1, 2, 1)));
        assert_eq!(
            difference(&[65, 0xd800], &[65, 0xd800, 0xdc00]),
            Some((1, 2, 1))
        );
    }
}
