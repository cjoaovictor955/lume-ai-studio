//! Shared by the main window and the history worker. Keep JS object handles
//! intact. A chat can have large Blob attachments and properties set to undefined.
use js_sys::{Array, Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

const CHARS_PER_TOKEN: f64 = 3.5;

fn estimate_tokens(chars: f64) -> f64 {
    (chars / CHARS_PER_TOKEN).ceil()
}

fn get(x: &JsValue, key: &str) -> JsValue {
    if !x.is_object() && !x.is_function() {
        return JsValue::UNDEFINED;
    }
    Reflect::get(x, &wasm_bindgen::intern(key).into()).unwrap_throw()
}

fn put(x: &JsValue, key: &str, value: impl Into<JsValue>) {
    if !Reflect::set(x, &wasm_bindgen::intern(key).into(), &value.into()).unwrap_throw() {
        wasm_bindgen::throw_str("Falha ao construir registro.")
    }
}

fn obj(fields: &[(&str, JsValue)]) -> JsValue {
    let out: JsValue = Object::new().into();
    for (key, value) in fields {
        put(&out, key, value);
    }
    out
}

fn call(target: &JsValue, key: &str, args: &[&JsValue]) -> Result<JsValue, JsValue> {
    let f = get(target, key)
        .dyn_into::<Function>()
        .map_err(|_| err(&format!("Operação indisponível: {key}")))?;
    let list = Array::new();
    for v in args {
        list.push(v);
    }
    f.apply(target, &list)
}

async fn wait(target: &JsValue, key: &str, args: &[&JsValue]) -> Result<JsValue, JsValue> {
    JsFuture::from(Promise::resolve(&call(target, key, args)?)).await
}

fn err(message: &str) -> JsValue {
    js_sys::Error::new(message).into()
}

fn nullish(x: &JsValue) -> bool {
    x.is_null() || x.is_undefined()
}
fn arr(x: &JsValue, key: &str) -> Array {
    get(x, key).unchecked_into()
}
fn copy_fields(x: &JsValue, keys: &[&str]) -> JsValue {
    let out: JsValue = Object::new().into();
    for k in keys {
        put(&out, k, get(x, k));
    }
    out
}
fn assign(x: &JsValue) -> JsValue {
    let src = x.unchecked_ref::<Object>();
    // Imported records may contain an own __proto__ key. Only use assign
    // if this cannot invoke the inherited setter on the destination.
    if Object::has_own(src, &wasm_bindgen::intern("__proto__").into()) {
        Object::from_entries(&Object::entries(src))
            .unwrap_throw()
            .into()
    } else {
        Object::assign(&Object::new(), src).into()
    }
}
fn text_len(x: &JsValue) -> u32 {
    if x.is_string() {
        x.unchecked_ref::<js_sys::JsString>().length()
    } else {
        0
    }
}
#[wasm_bindgen]
extern "C" {
    type DatedRow;
    #[wasm_bindgen(method, getter)]
    fn updated(this: &DatedRow) -> f64;
}

// One timestamp read per record, with stable ordering for ties. The common
// already-ordered case can copy the JS array without rebuilding it elementwise.
fn recent_first(rows: &Array) -> Array {
    let mut order = Vec::with_capacity(rows.length() as usize);
    let mut sorted = true;
    let mut previous = f64::INFINITY;
    for (index, row) in rows.iter().enumerate() {
        let time = row.unchecked_ref::<DatedRow>().updated();
        let time = if time.is_nan() { 0. } else { time };
        sorted &= previous >= time;
        previous = time;
        order.push((time, index as u32));
    }
    if sorted {
        return rows.slice_from(0);
    }
    order.sort_by(|a, b| b.0.total_cmp(&a.0));
    let output = Array::new_with_length(rows.length());
    for (at, (_, index)) in order.into_iter().enumerate() {
        output.set(at as u32, rows.get(index))
    }
    output
}

mod catalog;
mod chat_events;
mod chat_export;
mod code_project;
mod code_reader;
mod context_plan;
mod context_research;
mod delivery;
mod desk_codec;
mod desk_merge;
mod desk_team;
mod document_ranking;
mod draft_measure;
mod drive;
mod experiment;
mod folders;
mod history_summary;
mod history_view;
mod lab_reports;
mod layout;
mod merge;
mod outline;
mod preferences;
mod pricing;
mod project_actions;
mod proposals;
mod prose;
mod selection;
mod skill_library;
mod stream_blocks;
mod team;
mod titles;
mod updates;
mod vcs_automation;
mod vcs_extensions;
mod vcs_preview;
mod versions;
mod voice_flow;
mod voice_history;
mod voice_tools;
mod wave;
mod workspace;
