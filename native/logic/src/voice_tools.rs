//! Per-session voice tool protocol. Permissions and I/O stay with the host,
//! which supplies fresh limits before each action and after each await.
use js_sys::{Array, JsString, Map, Set, JSON};
use wasm_bindgen::prelude::*;

use crate::{err, get, nullish, obj, put, text_len};

#[wasm_bindgen]
extern "C" {
    // Provider IDs and argument strings must preserve individual UTF-16 units.
    #[wasm_bindgen(js_namespace = JSON, js_name = parse, catch)]
    fn parse_args(raw: &JsString) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(js_name = String, catch)]
    fn delegation_id(value: &JsValue) -> Result<JsValue, JsValue>;
}

fn record(value: &JsValue) -> bool {
    value.is_object() && !Array::is_array(value)
}

fn valid_call(item: &JsValue) -> bool {
    if !record(item) || get(item, "type") != "function_call" {
        return false;
    }
    let status = get(item, "status");
    (!status.is_truthy() || status == "completed")
        && (1..=256).contains(&text_len(&get(item, "call_id")))
        && get(item, "name").is_string()
        && get(item, "arguments").is_string()
}

fn usage(raw: &JsValue) -> JsValue {
    let input = get(raw, "input_tokens");
    let output = get(raw, "output_tokens");
    if !record(raw) || input.as_f64().is_none() || output.as_f64().is_none() {
        return JsValue::UNDEFINED;
    }
    let details = get(raw, "input_tokens_details");
    let cached = get(&details, "cached_tokens");
    let cached = if record(&details) && cached.as_f64().is_some() {
        cached
    } else {
        JsValue::UNDEFINED
    };
    obj(&[
        ("type", "usage".into()),
        ("input", input),
        ("output", output),
        ("cached", cached),
    ])
}

#[derive(Default)]
struct Budget {
    used: u32,
    round: u32,
}

impl Budget {
    fn begin(&mut self, rounds: f64) -> bool {
        self.round = self.round.saturating_add(1);
        f64::from(self.round) > rounds
    }

    fn reserve(&mut self, exhausted: bool, limit: f64, rounds: f64, length: u32) -> bool {
        if !exhausted
            && f64::from(self.round) <= rounds
            && f64::from(self.used) < limit
            && length <= 65_536
        {
            // Malformed and repeated arguments still spend an attempt.
            self.used = self.used.saturating_add(1);
            return true;
        }
        false
    }

    fn within(&self, limit: f64, rounds: f64) -> bool {
        f64::from(self.used) <= limit && f64::from(self.round) <= rounds
    }

    fn last(&self, limit: f64, rounds: f64) -> bool {
        f64::from(self.used) >= limit || f64::from(self.round) >= rounds
    }
}

#[wasm_bindgen]
#[derive(Default)]
pub struct VoiceToolPlan {
    live: bool,
    budget: Budget,
    speaking: bool,
    delegated: Map,
    repeated: Set,
    handled: Set,
    completed: Set,
}

impl VoiceToolPlan {
    fn pending(&self, calls: impl Iterator<Item = JsValue>) -> Array {
        let pending = Array::new();
        for call in calls {
            let id = get(&call, "call_id");
            if !self.handled.has(&id) {
                self.handled.add(&id);
                pending.push(&call);
            }
        }
        pending
    }

    fn realtime(&self, kind: &JsValue, event: &JsValue) -> JsValue {
        if kind == "input_audio_buffer.speech_started" || kind == "input_audio_buffer.committed" {
            return "reset".into();
        }
        if kind != "response.done" {
            return JsValue::UNDEFINED;
        }
        let response = get(event, "response");
        let output = get(&response, "output");
        if !record(&response)
            || get(&response, "status") != "completed"
            || !Array::is_array(&output)
        {
            return JsValue::UNDEFINED;
        }
        let calls = output.unchecked_ref::<Array>().iter().filter(valid_call);
        obj(&[("calls", self.pending(calls).into())])
    }

    fn delegation(&self, id: &JsValue) -> Array {
        let current = self.delegated.get(id);
        if current.is_undefined() {
            Array::new()
        } else {
            current.unchecked_into()
        }
    }
}

#[wasm_bindgen]
impl VoiceToolPlan {
    #[wasm_bindgen(constructor)]
    pub fn new(live: bool) -> Self {
        Self {
            live,
            ..Self::default()
        }
    }

    /// IDs are session-wide. Only the per-utterance budget and argument
    /// signatures restart after the host has aborted the previous operation.
    pub fn reset(&mut self) {
        self.delegated.clear();
        self.repeated.clear();
        self.speaking = false;
        self.budget = Budget::default();
    }

    pub fn ingest(&mut self, event: &JsValue) -> Result<JsValue, JsValue> {
        let kind = get(event, "type");
        if !self.live {
            return Ok(self.realtime(&kind, event));
        }
        if kind == "session.output_transcript.delta" {
            self.speaking = true;
        }
        if kind == "session.input_transcript.delta"
            && (self.speaking || self.budget.used > 0 || self.delegated.size() > 0)
        {
            return Ok("reset".into());
        }
        if kind != "response.event" {
            return Ok(JsValue::UNDEFINED);
        }
        let nested = get(event, "event");
        if !record(&nested) {
            return Ok(JsValue::UNDEFINED);
        }
        let id = get(event, "delegation_id");
        let id = if nullish(&id) {
            "".into()
        } else if id.is_string() {
            id
        } else {
            delegation_id(&id)?
        };
        let kind = get(&nested, "type");
        if kind == "response.output_item.done" {
            let item = get(&nested, "item");
            if valid_call(&item) {
                let calls = self.delegation(&id);
                calls.push(&item);
                self.delegated.set(&id, &calls);
            }
        } else if kind == "response.failed"
            || kind == "response.cancelled"
            || kind == "response.incomplete"
        {
            self.delegated.delete(&id);
        } else if kind == "response.completed" {
            let response = get(&nested, "response");
            let key = get(&response, "id");
            if record(&response) && key.is_string() && !self.completed.has(&key) {
                self.completed.add(&key);
                return Ok(obj(&[
                    ("delegation", id),
                    ("usage", usage(&get(&response, "usage"))),
                ]));
            }
        }
        Ok(JsValue::UNDEFINED)
    }

    /// Release the delegated calls only after accounting for the response.
    pub fn complete(&self, id: &JsValue) -> Array {
        let calls = self.delegation(id);
        self.delegated.delete(id);
        self.pending(calls.iter())
    }

    pub fn begin(&mut self, rounds: f64) -> bool {
        self.budget.begin(rounds)
    }

    pub fn reserve(&mut self, exhausted: bool, limit: f64, rounds: f64, length: u32) -> bool {
        self.budget.reserve(exhausted, limit, rounds, length)
    }

    pub fn arguments_for(&self, name: &JsValue, raw: &JsString) -> Result<JsValue, JsValue> {
        let args = parse_args(raw)?;
        let key = JSON::stringify(&Array::of2(name, &args))?;
        if !record(&args) || self.repeated.has(&key) {
            return Err(err("arguments"));
        }
        self.repeated.add(&key);
        Ok(args)
    }

    pub fn within(&self, limit: f64, rounds: f64) -> bool {
        self.budget.within(limit, rounds)
    }

    pub fn next_response(&self, exhausted: bool, limit: f64, rounds: f64) -> JsValue {
        if exhausted {
            return JsValue::UNDEFINED;
        }
        let next = obj(&[("type", "response.create".into())]);
        if !self.live && self.budget.last(limit, rounds) {
            put(&next, "response", obj(&[("tool_choice", "none".into())]));
        }
        next
    }

    pub fn output(&self, id: &JsValue, text: &JsString, image: &JsString, max_bytes: f64) -> Array {
        let reserved = if self.live { image.length() } else { 0 };
        let value = match truncate_at(max_bytes, reserved, text.length()) {
            Some(end) => text.slice(0, end).concat(&"… [truncated]".into()),
            None => text.clone(),
        };
        let picture = (image.length() != 0).then(|| {
            obj(&[
                ("type", "input_image".into()),
                ("image_url", image.clone().into()),
            ])
        });
        let output = match &picture {
            Some(photo) if self.live => {
                let part = obj(&[("type", "input_text".into()), ("text", value.into())]);
                Array::of2(&part, photo).into()
            }
            _ => value.into(),
        };
        let kind = if self.live {
            "response.item.create"
        } else {
            "conversation.item.create"
        };
        let envelope = |item| obj(&[("type", kind.into()), ("item", item)]);
        let messages = Array::of1(&envelope(obj(&[
            ("type", "function_call_output".into()),
            ("call_id", id.clone()),
            ("output", output),
        ])));
        if let Some(photo) = picture.filter(|_| !self.live) {
            messages.push(&envelope(obj(&[
                ("type", "message".into()),
                ("role", "user".into()),
                ("content", Array::of1(&photo).into()),
            ])));
        }
        messages
    }
}

// Allow six bytes per UTF-16 unit for JSON escapes. Live embeds the image
// in the same envelope, whereas Realtime sends a separate user message.
fn truncate_at(max_bytes: f64, image_units: u32, length: u32) -> Option<u32> {
    let room = ((max_bytes - f64::from(image_units) - 2_048.) / 6.).floor();
    let max = if room > 16_000. { 16_000. } else { room };
    (f64::from(length) > max).then(|| (max - 20.).max(0.) as u32)
}

#[cfg(test)]
mod tests {
    use super::{truncate_at, Budget};

    #[test]
    fn oversized_arguments_do_not_spend_an_attempt() {
        let mut budget = Budget::default();
        assert!(!budget.begin(1.));
        assert!(!budget.reserve(false, 1., 1., 65_537));
        assert!(budget.reserve(false, 1., 1., 65_536));
        assert!(!budget.reserve(false, 1., 1., 2));
        assert!(budget.last(1., 1.));
        assert!(!budget.within(0., 1.));
    }

    #[test]
    fn an_exhausted_round_cannot_restart_when_the_limit_increases() {
        let mut budget = Budget::default();
        let exhausted = budget.begin(0.);
        assert!(!budget.reserve(exhausted, 2., 2., 2));
    }

    #[test]
    fn text_limit_accounts_for_the_embedded_image_and_json_framing() {
        assert_eq!(truncate_at(3_048., 400, 100), None);
        assert_eq!(truncate_at(3_048., 400, 101), Some(80));
        assert_eq!(truncate_at(1_000., 0, 1), Some(0));
        assert_eq!(truncate_at(250_000., 0, 16_001), Some(15_980));
    }
}
