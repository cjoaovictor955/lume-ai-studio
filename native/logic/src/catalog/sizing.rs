//! Conservative local I/O hint. Never serialize a conversation to estimate
//! its size. Charge UTF-16 lengths and stop as soon as a limit is crossed.
use super::*;

const LIMIT: u32 = 128 * 1024;
const VALUE_COST: u32 = 32;
const MAX_DEPTH: u32 = 10;
const MAX_TURNS: u32 = 64;

fn charge(remaining: &mut u32, units: u32) -> bool {
    let Some(left) = remaining.checked_sub(units) else {
        return false;
    };
    *remaining = left;
    true
}

fn fits(
    value: &JsValue,
    depth: u32,
    remaining: &mut u32,
    fields: &Function,
) -> Result<bool, JsValue> {
    if depth > MAX_DEPTH || !charge(remaining, VALUE_COST) || !charge(remaining, text_len(value)) {
        return Ok(false);
    }
    if !value.is_object() {
        return Ok(true);
    }
    if Array::is_array(value) {
        let length = value.unchecked_ref::<Array>().length();
        if length > *remaining / VALUE_COST {
            return Ok(false);
        }
        for i in 0..length {
            if !fits(&Reflect::get_u32(value, i)?, depth + 1, remaining, fields)? {
                return Ok(false);
            }
        }
    } else {
        let keys = fields.call2(
            &JsValue::UNDEFINED,
            value,
            &(*remaining / VALUE_COST).into(),
        )?;
        if keys.is_undefined() {
            return Ok(false);
        }
        for key in keys.unchecked_ref::<Array>().iter() {
            let item = Reflect::get(value, &key)?;
            if !charge(remaining, text_len(&key)) || !fits(&item, depth + 1, remaining, fields)? {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

#[wasm_bindgen]
pub fn catalog_small(chat: &JsValue, fields: &Function) -> Result<bool, JsValue> {
    if !Reflect::get(chat, &"settings".into())?.is_truthy() {
        return Ok(false);
    }
    let turns = Reflect::get(chat, &"turns".into())?;
    if !Array::is_array(&turns) || turns.unchecked_ref::<Array>().length() > MAX_TURNS {
        return Ok(false);
    }
    let mut remaining = LIMIT;
    fits(chat, 0, &mut remaining, fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_budget_fits_but_an_extra_utf16_unit_does_not() {
        let mut remaining = LIMIT;
        assert!(charge(&mut remaining, VALUE_COST));
        assert!(charge(&mut remaining, LIMIT - VALUE_COST));
        assert!(!charge(&mut remaining, 1));
    }
}
