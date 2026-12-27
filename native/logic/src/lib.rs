//! Shared by the main window and the history worker. Keep JS object handles
//! intact. A chat can have large Blob attachments and properties set to undefined.
use js_sys::{Array, Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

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
fn recent_first(rows: &Array) -> Array {
    let mut items: Vec<_> = rows
        .iter()
        .map(|item| (get(&item, "updated").as_f64().unwrap_or_default(), item))
        .collect();
    items.sort_by(|a, b| b.0.total_cmp(&a.0));
    items.into_iter().map(|(_, item)| item).collect()
}

mod catalog;
mod drive;
mod merge;
mod versions;
mod workspace;
