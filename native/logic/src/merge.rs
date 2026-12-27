//! Keep serialized bytes, nested chat objects and attachment bodies in the
//! caller's realm. Only identifiers and schema tags need Rust strings.
use crate::{call, err, get, obj, put, wait};
use js_sys::{Array, Function, JsString, Map, Number, Object, Promise, Reflect, Set, JSON};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

type Output = Result<JsValue, JsValue>;
const BATCH_ROWS: usize = 16;

mod history;
mod profile;

// Structural getters avoid Reflect and repeated key conversion. Check parsed
// objects before following a nested field, since remote JSON can contain null.
macro_rules! fields {
    ($($name:ident),+) => {
        #[wasm_bindgen]
        extern "C" {
            type Record;
            $(
                #[wasm_bindgen(method, getter)]
                fn $name(this: &Record) -> JsValue;
            )+
        }
    };
}
fields!(
    id, folder, updated, settings, system, provider, model, temporary, turns, prompt, answer, role,
    text
);

fn lookup(rows: &JsValue, key: &JsValue) -> Output {
    Reflect::get(rows, key)
}

fn insert(rows: &JsValue, key: &JsValue, value: &JsValue) -> Result<(), JsValue> {
    if !Reflect::set(rows, key, value)? {
        return Err(err("Não foi possível salvar o registro."));
    }
    Ok(())
}

fn copy_record(row: &JsValue) -> Output {
    let record = row.unchecked_ref::<Object>();
    // In JSON "__proto__" is data. Avoid the legacy setter on a plain target.
    if Object::has_own(record, &wasm_bindgen::intern("__proto__").into()) {
        Ok(Object::from_entries(&Object::entries(record))?.into())
    } else {
        Ok(Object::assign(&Object::new(), record).into())
    }
}

fn keys(rows: &JsValue) -> Array {
    Object::keys(rows.unchecked_ref::<Object>())
}

async fn hashes(hash: &Function, values: &[JsValue]) -> Result<Array, JsValue> {
    let promises = Array::new();
    for value in values {
        promises.push(&hash.call1(&JsValue::UNDEFINED, value)?);
    }
    Ok(JsFuture::from(Promise::all(&promises))
        .await?
        .unchecked_into())
}

fn index(chats: &Array) -> Map {
    let entries = Map::new();
    for chat in chats.iter() {
        entries.set(&get(&chat, "id"), &chat);
    }
    entries
}

fn remove(row: &JsValue, key: &JsValue) -> Result<(), JsValue> {
    if !Reflect::delete_property(row.unchecked_ref::<Object>(), key)? {
        return Err(err("Não foi possível atualizar o registro."));
    }
    Ok(())
}

#[wasm_bindgen]
extern "C" {
    // Avoid re-encoding JSON (including unpaired surrogates) in Wasm.
    #[wasm_bindgen(catch, js_namespace = JSON, js_name = parse)]
    fn parse(json: &JsValue) -> Result<JsValue, JsValue>;
}
