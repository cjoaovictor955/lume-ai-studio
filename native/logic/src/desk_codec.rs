//! Portable Work/Code data. Build fresh records in revision-hash order.
//! Keep strings as JS handles, including lone surrogates and distinct IDs.
use crate::{copy_fields, get, obj, put, text_len};
use js_sys::{Array, Function, Set};
use wasm_bindgen::prelude::*;

type Checked = Option<JsValue>;
const MAX_SAFE: f64 = 9_007_199_254_740_991.;
const MAX_LIMIT: f64 = 100_000_000.;
pub(crate) const MAX_DESK_ITEMS: u32 = 10_000;

fn record(value: JsValue) -> Checked {
    (value.is_object() && !Array::is_array(&value)).then_some(value)
}

fn text(value: JsValue) -> Checked {
    value.is_string().then_some(value)
}

fn flag(value: JsValue) -> Checked {
    value.as_bool().map(|_| value)
}

fn id(value: JsValue) -> Checked {
    if !(1..=256).contains(&text_len(&value)) {
        return None;
    }
    // Conversion is only for detecting forbidden ASCII. Never use it as a key.
    (!value
        .as_string()?
        .bytes()
        .any(|b| matches!(b, 0..=31 | b'/' | b'\\')))
    .then_some(value)
}

#[wasm_bindgen]
pub fn desk_project_id(value: JsValue) -> Option<JsValue> {
    if value == "" {
        Some(value)
    } else {
        id(value)
    }
}

fn valid_count(n: f64, min: f64, max: f64) -> bool {
    (min..=max).contains(&n) && n.fract() == 0.
}

fn count(value: JsValue, min: f64, max: f64) -> Checked {
    valid_count(value.as_f64()?, min, max).then_some(value)
}

fn choice(value: JsValue, choices: &[&str]) -> Checked {
    choices.iter().any(|s| value == *s).then_some(value)
}

fn effort(value: JsValue) -> Checked {
    choice(
        value,
        &["auto", "none", "low", "medium", "high", "xhigh", "max"],
    )
}

fn list(
    value: JsValue,
    min: u32,
    max: u32,
    mut project: impl FnMut(JsValue) -> Checked,
) -> Checked {
    if !Array::is_array(&value) {
        return None;
    }
    let items: Array = value.unchecked_into();
    if !(min..=max).contains(&items.length()) {
        return None;
    }
    let out = Array::new();
    for item in items.iter() {
        out.push(&project(item)?);
    }
    Some(out.into())
}

fn unique(mut project: impl FnMut(JsValue) -> Checked) -> impl FnMut(JsValue) -> Checked {
    let seen = Set::new(&JsValue::UNDEFINED);
    move |value| {
        let item = project(value)?;
        let key = if item.is_string() {
            item.clone()
        } else {
            get(&item, "id")
        };
        if seen.has(&key) {
            return None;
        }
        seen.add(&key);
        Some(item)
    }
}

fn limits(value: JsValue) -> Checked {
    let limits = record(value)?;
    let out = obj(&[(
        "maxOutput",
        count(get(&limits, "maxOutput"), 1., MAX_LIMIT)?,
    )]);
    let context = get(&limits, "context");
    if !context.is_undefined() {
        put(&out, "context", count(context, 1., MAX_LIMIT)?);
    }
    let efforts = get(&limits, "efforts");
    if !efforts.is_undefined() {
        put(&out, "efforts", list(efforts, 0, 16, effort)?);
    }
    Some(out)
}

fn settings(value: JsValue, accepts: &Function) -> Checked {
    let s = record(value)?;
    let model = text(get(&s, "model"))?;
    let provider = text(get(&s, "provider"))?;
    let cache = get(&s, "promptCache");
    // The live model registry and cache policy are shared with chat.
    if accepts
        .call3(&JsValue::UNDEFINED, &model, &provider, &cache)
        .unwrap_throw()
        != true
    {
        return None;
    }
    let out = obj(&[
        ("provider", provider),
        ("model", model),
        ("system", text(get(&s, "system"))?),
        ("effort", effort(get(&s, "effort"))?),
        ("web", flag(get(&s, "web"))?),
        ("code", flag(get(&s, "code"))?),
        ("image", flag(get(&s, "image"))?),
    ]);
    for key in ["pro", "compact", "rolling", "recallWeb", "reuseCode"] {
        let value = get(&s, key);
        if !value.is_undefined() {
            put(&out, key, flag(value)?);
        }
    }
    let memory = get(&s, "memory");
    if !memory.is_undefined() {
        put(&out, "memory", choice(memory, &["1g", "4g", "16g", "64g"])?);
    }
    for key in ["maxTokens", "toolLimit"] {
        let value = get(&s, key);
        if !value.is_undefined() {
            put(&out, key, count(value, 0., MAX_LIMIT)?);
        }
    }
    for (key, max) in [("temperature", 2.), ("topP", 1.), ("repetition", 2.)] {
        let value = get(&s, key);
        if !value.is_undefined() {
            if !(0.0..=max).contains(&value.as_f64()?) {
                return None;
            }
            put(&out, key, value);
        }
    }
    let bounds = get(&s, "limits");
    if !bounds.is_undefined() {
        put(&out, "limits", limits(bounds)?);
    }
    if !cache.is_undefined() {
        let cache = record(cache)?;
        let provider = get(&cache, "provider");
        if provider != "gemini" {
            let fields: &[&str] = if provider == "anthropic" {
                &["provider", "mode", "ttl"]
            } else if !get(&cache, "mode").is_undefined() {
                &["provider", "key", "mode", "ttl"]
            } else {
                &["provider", "key", "retention"]
            };
            put(&out, "promptCache", copy_fields(&cache, fields));
        }
    }
    Some(out)
}

fn member(value: JsValue, accepts: &Function) -> Checked {
    let m = record(value)?;
    let out = obj(&[
        ("id", id(get(&m, "id"))?),
        ("name", text(get(&m, "name"))?),
        ("mission", text(get(&m, "mission"))?),
        ("window", count(get(&m, "window"), 0., MAX_LIMIT)?),
    ]);
    let vcs = get(&m, "vcs");
    if !vcs.is_undefined() {
        put(&out, "vcs", id(vcs)?);
    }
    put(
        &out,
        "skills",
        list(get(&m, "skills"), 0, 10_000, unique(id))?,
    );
    put(&out, "settings", settings(get(&m, "settings"), accepts)?);
    Some(out)
}

fn row(value: JsValue) -> Checked {
    let r = record(value)?;
    let out = obj(&[
        ("name", text(get(&r, "name"))?),
        ("model", text(get(&r, "model"))?),
        ("round", count(get(&r, "round"), 1., 4.)?),
        ("text", text(get(&r, "text"))?),
        ("calls", count(get(&r, "calls"), 0., 96.)?),
        ("events", list(get(&r, "events"), 0, 100_000, text)?),
        (
            "status",
            choice(
                get(&r, "status"),
                &["done", "error", "cancelled", "skipped"],
            )?,
        ),
    ]);
    for key in ["input", "output", "cached", "measured"] {
        put(&out, key, count(get(&r, key), 0., MAX_SAFE)?);
    }
    Some(out)
}

fn report(value: JsValue) -> Checked {
    let report = record(value)?;
    Some(obj(&[
        ("task", text(get(&report, "task"))?),
        (
            "created",
            count(get(&report, "created"), 0., 8_640_000_000_000_000.)?,
        ),
        ("rows", list(get(&report, "rows"), 1, 32, row)?),
    ]))
}

fn task(value: JsValue) -> Checked {
    let task = record(value)?;
    Some(obj(&[
        ("id", id(get(&task, "id"))?),
        ("text", text(get(&task, "text"))?),
        ("done", flag(get(&task, "done"))?),
    ]))
}

fn team(value: JsValue, accepts: &Function) -> Checked {
    let team = record(value)?;
    Some(obj(&[
        (
            "members",
            list(get(&team, "members"), 1, 8, unique(|v| member(v, accepts)))?,
        ),
        ("strategy", count(get(&team, "strategy"), 0., 2.)?),
        ("rounds", count(get(&team, "rounds"), 1., 4.)?),
        ("parallel", count(get(&team, "parallel"), 1., 4.)?),
        ("cap", count(get(&team, "cap"), 0., 96.)?),
    ]))
}

#[wasm_bindgen]
pub fn portable_desk(value: JsValue, accepts: &Function) -> Option<JsValue> {
    let desk = record(value)?;
    let out = obj(&[
        ("task", text(get(&desk, "task"))?),
        ("notes", flag(get(&desk, "notes"))?),
        (
            "tasks",
            list(get(&desk, "tasks"), 0, 100_000, unique(task))?,
        ),
        ("team", team(get(&desk, "team"), accepts)?),
        ("history", list(get(&desk, "history"), 0, 20, report)?),
    ]);
    let excerpts = get(&desk, "excerpts");
    if !excerpts.is_undefined() {
        let mut remaining = 250_000u32;
        let items = list(excerpts, 0, remaining, |item| {
            remaining = remaining.checked_sub(text_len(&item))?;
            text(item)
        })?;
        put(&out, "excerpts", items);
    }
    Some(out)
}

#[wasm_bindgen]
pub fn decode_desks(value: JsValue, accepts: &Function) -> Option<JsValue> {
    if value.is_undefined() {
        return Some(Array::new().into());
    }
    let bundle = record(value)?;
    if get(&bundle, "version").as_f64()? != 1. {
        return None;
    }
    let work = Set::new(&JsValue::UNDEFINED);
    let code = Set::new(&JsValue::UNDEFINED);
    list(get(&bundle, "entries"), 0, MAX_DESK_ITEMS, |value| {
        let entry = record(value)?;
        let mode = choice(get(&entry, "mode"), &["work", "code"])?;
        let project = desk_project_id(get(&entry, "project"))?;
        let seen = if mode == "work" { &work } else { &code };
        if seen.has(&project) {
            return None;
        }
        seen.add(&project);
        let versions = list(get(&entry, "versions"), 1, MAX_DESK_ITEMS, |v| {
            portable_desk(v, accepts)
        })?;
        Some(obj(&[
            ("mode", mode),
            ("project", project),
            ("versions", versions),
        ]))
    })
}

#[cfg(test)]
mod tests {
    use super::{valid_count, MAX_SAFE};

    #[test]
    fn counts_use_inclusive_javascript_safe_integer_limits() {
        for n in [-0.0, 1., MAX_SAFE] {
            assert!(valid_count(n, 0., MAX_SAFE));
        }
        for n in [-1., 0.5, MAX_SAFE + 1., f64::NAN, f64::INFINITY] {
            assert!(!valid_count(n, 0., MAX_SAFE));
        }
        assert!(!valid_count(0., 1., 4.));
    }
}
