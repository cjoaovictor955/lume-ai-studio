//! Restore saved display preferences using the same choices as the editor.
use crate::{assign, call, get, put};
use js_sys::{Array, Object, RegExp};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    // Titles and placeholders must survive JSON parsing even with unpaired UTF-16 units.
    #[wasm_bindgen(catch, js_namespace = JSON, js_name = parse)]
    fn parse_theme(raw: &JsValue) -> Result<JsValue, JsValue>;
}

#[wasm_bindgen]
pub fn restore_appearance(
    raw: &JsValue,
    defaults: &JsValue,
    flags: &Array,
    limits: &Array,
    fonts: &Array,
    colors: &Array,
) -> JsValue {
    let look = assign(defaults);
    let palette = Object::new();
    put(&look, "palette", &palette);
    let Ok(data) = parse_theme(raw) else {
        return look;
    };
    if !data.is_object() {
        return look;
    }
    for key in flags.iter().filter_map(|key| key.as_string()) {
        if let Some(value) = get(&data, &key).as_bool() {
            put(&look, &key, value);
        }
    }
    for range in limits.iter() {
        let range = range.unchecked_ref::<Array>();
        if let (Some(key), Some(min), Some(max)) = (
            range.get(0).as_string(),
            range.get(1).as_f64(),
            range.get(2).as_f64(),
        ) {
            if let Some(value) = get(&data, &key)
                .as_f64()
                .filter(|n| (min..=max).contains(n))
            {
                put(&look, &key, value);
            }
        }
    }
    // Before the fluid switch existed, a custom width always meant fixed layout.
    let fluid = get(&data, "fluid")
        .as_bool()
        .unwrap_or_else(|| get(&look, "width") == get(defaults, "width"));
    put(&look, "fluid", fluid);
    for key in ["title", "placeholder"] {
        let value = get(&data, key);
        if value.is_string() {
            put(&look, key, value);
        }
    }
    let font = get(&data, "font");
    if fonts.includes(&font, 0) {
        put(&look, "font", font);
    }
    let saved = get(&data, "palette");
    if saved.is_object() {
        let hex = RegExp::new("^#[0-9a-f]{6}$", "i");
        for key in colors.iter().filter_map(|key| key.as_string()) {
            let color = get(&saved, &key);
            if color.is_undefined() {
                continue;
            }
            // A failed JS coercion in a malformed palette must not block opening the editor.
            match call(&hex, "test", &[&color]) {
                Ok(valid) if valid.is_truthy() => put(&palette, &key, color),
                Ok(_) => (),
                Err(_) => break,
            }
        }
    }
    look
}

#[wasm_bindgen]
pub enum MotionMode {
    System = "system",
    On = "on",
    Off = "off",
}

#[wasm_bindgen]
pub fn motion_mode(raw: &JsValue, legacy: bool) -> MotionMode {
    MotionMode::from_js_value(raw).unwrap_or(if legacy {
        MotionMode::System
    } else {
        MotionMode::Off
    })
}
