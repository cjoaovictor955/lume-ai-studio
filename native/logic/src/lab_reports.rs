//! Lab requests, local suites and exports keep JS strings and attachment handles intact.
use crate::experiment::{lab_challenge, lab_grade_trial, parse_json, trimmed};
use crate::{assign, call, err, get, nullish, obj, put};
use js_sys::{Array, Function, JsString, Map, Number, Object, Set};
use wasm_bindgen::prelude::*;

fn usable(model: &JsValue) -> bool {
    model.is_truthy()
        && !get(model, "picture").is_truthy()
        && !get(model, "unavailable").is_truthy()
}

#[wasm_bindgen]
pub fn lab_vision(id: &JsValue, model: &JsValue, vision: &Function) -> Result<bool, JsValue> {
    if !usable(model) {
        return Ok(false);
    }
    supports_images(id, model, vision)
}

fn supports_images(id: &JsValue, model: &JsValue, vision: &Function) -> Result<bool, JsValue> {
    let provider = get(model, "provider");
    if matches!(
        provider.as_string().as_deref(),
        Some("openai" | "anthropic" | "gemini" | "studio")
    ) {
        return Ok(true);
    }
    let api = get(model, "apiId");
    Ok(vision
        .call2(
            &JsValue::UNDEFINED,
            if nullish(&api) { id } else { &api },
            &provider,
        )?
        .is_truthy())
}

fn exceeds_context(size: f64, context: f64) -> bool {
    size > context - (context * 0.15).ceil().min(512.)
}

struct Sample {
    text: JsValue,
    files: JsValue,
    audio: JsValue,
    size: Option<f64>,
}

impl Sample {
    fn read(sample: &JsValue) -> Self {
        Self {
            text: get(sample, "text"),
            files: get(sample, "files"),
            audio: get(sample, "audioWav"),
            size: None,
        }
    }
}

fn validate_target(
    id: &JsValue,
    sample: &mut Sample,
    adapters: &JsValue,
) -> Result<JsValue, JsValue> {
    let selected = call(adapters, "resolveModel", &[id])?;
    let failure = |key: &str| get(adapters, key);
    if !usable(&selected) {
        return Err(failure("chat"));
    }
    if sample.audio.is_truthy() && !call(adapters, "acceptsWav", &[&selected])?.is_truthy() {
        return Err(failure("audio"));
    }
    if get(&sample.files, "length").is_truthy()
        && !supports_images(id, &selected, &get(adapters, "vision").dyn_into()?)?
    {
        return Err(failure("image"));
    }
    // The same capture may target two models. Count its text and files once.
    let size = match sample.size {
        Some(size) => size,
        None => {
            let size = call(adapters, "estimate", &[&sample.text, &sample.files])?
                .as_f64()
                .filter(|n| n.is_finite() && *n >= 0.)
                .ok_or_else(|| failure("context"))?;
            sample.size = Some(size);
            size
        }
    };
    let context = get(&selected, "context")
        .as_f64()
        .filter(|n| n.is_finite() && *n > 0.)
        .ok_or_else(|| failure("context"))?;
    if exceeds_context(size, context) {
        return Err(failure("context"));
    }
    Ok(selected)
}

fn request(id: &JsValue, sample: &mut Sample, adapters: &JsValue) -> Result<JsValue, JsValue> {
    let selected = validate_target(id, sample, adapters)?;
    // Only task content may leave the device. In particular, never spread the sample.
    let request = call(adapters, "withModel", &[&selected])?;
    put(&request, "lab", true);
    for key in ["web", "code", "image"] {
        put(&request, key, false);
    }
    let messages = Array::new();
    messages.push(&obj(&[
        ("role", "user".into()),
        ("text", sample.text.clone()),
        ("files", sample.files.clone()),
    ]));
    put(&request, "messages", messages);
    put(&request, "audioWav", &sample.audio);
    Ok(request)
}

#[wasm_bindgen]
pub fn lab_request(id: &JsValue, sample: &JsValue, adapters: &JsValue) -> Result<JsValue, JsValue> {
    request(id, &mut Sample::read(sample), adapters)
}

// Build the entire queue before the first send, preserving target order.
#[wasm_bindgen]
pub fn lab_requests(
    models: &Array,
    sample: &JsValue,
    adapters: &JsValue,
) -> Result<Array, JsValue> {
    let mut sample = Sample::read(sample);
    let requests = Array::new();
    for model in models.iter() {
        requests.push(&request(&model, &mut sample, adapters)?);
    }
    Ok(requests)
}

#[wasm_bindgen]
pub fn lab_trial(model: &JsValue, title: &JsValue, sample: &JsValue) -> JsValue {
    obj(&[
        ("title", title.clone()),
        ("model", model.clone()),
        ("span", get(sample, "span")),
        ("response", "".into()),
        ("expected", get(sample, "expected")),
        ("elapsed", 0.into()),
    ])
}

#[wasm_bindgen]
pub fn lab_event(
    trial: &JsValue,
    event: &JsValue,
    valid_usage: &Function,
    elapsed: &Function,
    progress: &Function,
) -> Result<bool, JsValue> {
    match get(event, "type").as_string().as_deref() {
        Some("text") => {
            let delta = get(event, "delta");
            if delta.is_truthy() {
                if nullish(&get(trial, "first")) {
                    put(trial, "first", elapsed.call0(&JsValue::UNDEFINED)?);
                }
                let response = get(trial, "response")
                    .unchecked_ref::<JsString>()
                    .concat(&delta);
                put(trial, "response", &response);
                progress.call1(&JsValue::UNDEFINED, &response)?;
            }
        }
        Some("usage") if valid_usage.call1(&JsValue::UNDEFINED, event)?.is_truthy() => {
            put(trial, "usage", event);
            for key in ["input", "output"] {
                put(trial, key, get(event, key));
            }
        }
        Some("warning") => put(trial, "warning", get(event, "message")),
        Some("error") => return Err(js_error(&get(event, "message"))),
        Some("done") => {
            put(trial, "partialUsage", get(event, "partialUsage"));
            return Ok(true);
        }
        _ => {}
    }
    Ok(false)
}

fn js_error(message: &JsValue) -> JsValue {
    let error = err("");
    put(&error, "message", message);
    error
}

#[wasm_bindgen]
pub fn lab_finish(
    trial: &JsValue,
    done: bool,
    elapsed: &Function,
    now: &Function,
    interrupted: &str,
) -> Result<JsValue, JsValue> {
    if !done || trimmed(&get(trial, "response")).is_undefined() {
        return Err(err(interrupted));
    }
    put(trial, "elapsed", elapsed.call0(&JsValue::UNDEFINED)?);
    put(trial, "finishedAt", now.call0(&JsValue::UNDEFINED)?);
    Ok(lab_grade_trial(trial, "exact"))
}

#[wasm_bindgen]
pub fn lab_turns(rows: &Array, new_answer: &Function) -> Result<Array, JsValue> {
    let turns = Array::new();
    for row in rows.iter() {
        let answer = new_answer.call1(&JsValue::UNDEFINED, &get(&row, "model"))?;
        for field in ["usage", "partialUsage", "finishedAt"] {
            put(&answer, field, get(&row, field));
        }
        let prompt = obj(&[("role", "user".into()), ("text", "".into())]);
        turns.push(&obj(&[("prompt", prompt), ("answer", answer)]));
    }
    Ok(turns)
}

#[wasm_bindgen]
pub fn lab_report(
    rows: &Array,
    revealed: bool,
    cost: &Function,
    incomplete: &Function,
) -> Result<Array, JsValue> {
    let report = Array::new();
    for row in rows.iter() {
        let alias = get(&row, "alias");
        if !revealed && alias.is_truthy() {
            // An allowlist also protects blind exports from future provider metadata.
            let hidden = obj(&[("alias", alias.clone()), ("model", alias)]);
            for key in [
                "batch", "vote", "title", "span", "response", "expected", "match", "grading",
                "elapsed", "first", "input", "output",
            ] {
                put(&hidden, key, get(&row, key));
            }
            report.push(&hidden);
            continue;
        }
        let total = cost.call1(&JsValue::UNDEFINED, &row)?;
        let priced = get(&total, "priced");
        let out = assign(&row);
        put(
            &out,
            "costUsd",
            if priced.is_truthy() {
                get(&total, "total")
            } else {
                JsValue::NULL
            },
        );
        put(
            &out,
            "estimatedCost",
            priced.as_f64().unwrap_or_default()
                > get(&total, "reportedCount").as_f64().unwrap_or_default(),
        );
        put(
            &out,
            "partialCost",
            incomplete.call1(&JsValue::UNDEFINED, &total)?,
        );
        put(&out, "unknownCache", get(&total, "unknownCache"));
        report.push(&out);
    }
    Ok(report)
}

#[wasm_bindgen]
pub fn lab_result_list(rows: &Array, different: &Set, pending: &Set, view: &str) -> Array {
    let list = Array::new();
    let count = rows.length();
    for (i, row) in rows.iter().enumerate() {
        let include = match view {
            "all" => true,
            "hits" => get(&row, "match").as_bool() == Some(true),
            "misses" => get(&row, "match").as_bool() == Some(false),
            "ungraded" => get(&row, "match").is_undefined(),
            "pairs" | "pending" => {
                let batch = get(&row, "batch");
                !batch.is_undefined()
                    && (if view == "pairs" { different } else { pending }).has(&batch)
            }
            _ => false,
        };
        if include {
            list.push(&obj(&[("row", row), ("id", (count - i as u32).into())]));
        }
    }
    list
}

#[wasm_bindgen]
pub fn lab_draft(
    mode: &JsValue,
    title: &JsValue,
    level: f64,
    lang: &str,
    random: &Function,
) -> Result<JsValue, JsValue> {
    let label = title.as_string().unwrap_or_default();
    let original = lab_challenge(&label, level, lang, random)?;
    let draw = || random.call0(&JsValue::UNDEFINED);
    let pattern = match label.as_str() {
        "Código minúsculo" => {
            let code = draw()?
                .unchecked_ref::<Number>()
                .to_string_with_radix(36)?
                .slice(2, 10)
                .pad_end(8, "0")
                .to_upper_case();
            obj(&[("code", code.into())])
        }
        "Contar formas" => {
            let circles = Array::new();
            let side = 4. + level * 2.;
            for _ in 0..((side * side / 2.) as u32) {
                circles.push(&JsValue::from_bool(
                    draw()?.as_f64().is_some_and(|v| v < 0.45),
                ));
            }
            obj(&[("circles", circles.into())])
        }
        _ => JsValue::UNDEFINED,
    };
    Ok(obj(&[
        ("mode", mode.clone()),
        ("title", title.clone()),
        ("level", level.into()),
        ("original", original.clone()),
        ("taskText", get(&original, "text")),
        ("pattern", pattern),
    ]))
}

fn draft_key(mode: &JsValue, title: &JsValue) -> JsString {
    mode.unchecked_ref::<JsString>()
        .concat(&"/".into())
        .concat(title)
}

#[wasm_bindgen]
pub fn lab_switch_draft(
    last: &Map,
    saved: &Map,
    current: &JsValue,
    mode: &JsValue,
    title: &JsValue,
    lang: &str,
    random: &Function,
) -> Result<JsValue, JsValue> {
    let from = get(current, "mode");
    let previous = get(current, "title");
    last.set(&from, &previous);
    saved.set(&draft_key(&from, &previous), current);
    let draft = saved.get(&draft_key(mode, title));
    if nullish(&draft) {
        lab_draft(mode, title, 1., lang, random)
    } else {
        Ok(draft)
    }
}

#[wasm_bindgen]
pub fn lab_round(
    batch: f64,
    title: &JsValue,
    sample: &JsValue,
    targets: &Array,
    blind: bool,
    random: &Function,
) -> Result<JsValue, JsValue> {
    let pair = blind && targets.length() == 2;
    let order = if pair
        && random
            .call0(&JsValue::UNDEFINED)?
            .as_f64()
            .is_some_and(|v| v < 0.5)
    {
        targets.slice_from(0).reverse().into()
    } else {
        JsValue::from(targets)
    };
    Ok(obj(&[
        ("batch", batch.into()),
        ("title", title.clone()),
        ("sample", sample.clone()),
        ("order", order),
        ("blind", pair.into()),
        ("offset", 0.into()),
    ]))
}

fn alias(blind: bool, index: f64) -> JsValue {
    if !blind {
        JsValue::UNDEFINED
    } else if index == 0. {
        "A".into()
    } else {
        "B".into()
    }
}

#[wasm_bindgen]
pub fn lab_start_round(
    round: &JsValue,
    index: f64,
    model: &JsValue,
    blind: bool,
    start: &Function,
) -> Result<(), JsValue> {
    let pending = assign(round);
    put(&pending, "offset", index);
    start.call3(&JsValue::UNDEFINED, &pending, model, &alias(blind, index))?;
    Ok(())
}

#[wasm_bindgen]
pub fn lab_round_result(result: &JsValue, batch: f64, blind: bool, index: f64) -> JsValue {
    let row = assign(result);
    put(&row, "batch", batch);
    put(&row, "alias", alias(blind, index));
    row
}

#[wasm_bindgen]
pub fn lab_quick_suite(level: f64, lang: &str, random: &Function) -> Result<Array, JsValue> {
    let cases = Array::new();
    for title in [
        "Conta encadeada",
        "Ordenação",
        "Cruzar tabelas",
        "Extrair pedido",
    ] {
        let sample = lab_challenge(title, level, lang, random)?;
        cases.push(&obj(&[
            ("title", title.into()),
            ("text", get(&sample, "text")),
            ("expected", get(&sample, "expected")),
        ]));
    }
    Ok(cases)
}

#[wasm_bindgen]
pub fn lab_read_suite(raw: &JsString, titles: &Array, invalid: &str) -> Result<Array, JsValue> {
    let data = parse_json(raw)
        .map_err(|_| err(invalid))?
        .dyn_into::<Array>()
        .map_err(|_| err(invalid))?;
    if data.length() == 0 {
        return Err(err(invalid));
    }
    let cases = Array::new();
    for item in data.iter() {
        let text = trimmed(&get(&item, "text"));
        let mut title = get(&item, "title");
        let expected = get(&item, "expected");
        if text.is_undefined()
            || (!title.is_undefined() && !title.is_string())
            || (!expected.is_undefined() && !expected.is_string())
            || Object::keys(item.unchecked_ref::<Object>())
                .iter()
                .any(|k| k != "title" && k != "text" && k != "expected")
        {
            return Err(err(invalid));
        }
        if !titles.includes(&title, 0) {
            title = "Personalizado".into();
        }
        cases.push(&obj(&[
            ("title", title),
            ("text", text),
            ("expected", trimmed(&expected)),
        ]));
    }
    Ok(cases)
}

#[wasm_bindgen]
pub fn lab_check_suite(
    cases: &Array,
    models: &Array,
    adapters: &JsValue,
    completed: u32,
) -> Result<(), JsValue> {
    for (index, entry) in cases.iter().enumerate() {
        // Imported suites never supply attachments or an answer key to a model.
        let mut sample = Sample {
            text: get(&entry, "text"),
            files: JsValue::UNDEFINED,
            audio: JsValue::UNDEFINED,
            size: None,
        };
        for model in models.iter() {
            if let Err(error) = validate_target(&model, &mut sample, adapters) {
                if error.is_instance_of::<js_sys::Error>() {
                    let task = u64::from(completed) + index as u64 + 1;
                    let prefix = JsString::from(format!("#{task} · "));
                    return Err(js_error(&prefix.concat(&get(&error, "message"))));
                }
                return Err(error);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::exceeds_context;

    #[test]
    fn accepts_exact_limit_with_rounded_or_capped_reserve() {
        for (context, limit) in [(101., 85.), (4096., 3584.)] {
            assert!(!exceeds_context(limit, context));
            assert!(exceeds_context(limit + 1., context));
        }
    }
}
