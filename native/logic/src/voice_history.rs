//! Keep transcripts, provider IDs, and documents as JS strings. A delta can
//! split a surrogate pair and must survive intact until the next delta.
use js_sys::{Array, Date, Function, JsString, Map, Object};
use wasm_bindgen::prelude::*;

use crate::{arr, assign, call, err, get, nullish, obj, put};

struct Budget {
    remaining: f64,
    slots: usize,
}

impl Budget {
    fn new(limit: f64, instructions: f64, live: bool) -> Option<Self> {
        // Reserve headroom for subsequent speech and protocol framing.
        let mut remaining = (limit * 0.8).floor() - instructions;
        if remaining < 0. {
            return None;
        }
        if live && remaining > 7_500. {
            remaining = 7_500.;
        }
        Some(Self {
            remaining,
            slots: if live { 128 } else { usize::MAX },
        })
    }

    fn take(&mut self, cost: f64, messages: usize) -> bool {
        if cost > self.remaining || messages > self.slots {
            return false;
        }
        self.remaining -= cost;
        self.slots -= messages;
        true
    }
}

fn document(file: &JsValue) -> Option<JsString> {
    (get(file, "mime") == "text/plain").then(|| {
        get(file, "name")
            .unchecked_ref::<JsString>()
            .concat(&"\n".into())
            .concat(&get(file, "data"))
    })
}

// The host can project and measure both messages in a single call. The
// policy (pins, framing cost, order, file fallback and clipping) stays here.
#[wasm_bindgen]
extern "C" {
    type SeedSource;
    #[wasm_bindgen(method, structural, catch)]
    fn project(this: &SeedSource, turn: &JsValue) -> Result<SeedPair, JsValue>;
    type SeedPair;
    #[wasm_bindgen(method, getter)]
    fn messages(this: &SeedPair) -> Array;
    #[wasm_bindgen(method, getter)]
    fn weight(this: &SeedPair) -> f64;
}

#[wasm_bindgen]
pub fn voice_content(text: &JsString, files: &Array) -> JsString {
    let parts = Array::new();
    if text.length() > 0 {
        parts.push(text);
    }
    for file in files.iter() {
        if let Some(text) = document(&file) {
            parts.push(&text);
        }
    }
    parts.join("\n\n")
}

fn tokens(estimate: &Function, text: &JsValue) -> Result<f64, JsValue> {
    estimate
        .call1(&JsValue::UNDEFINED, text)?
        .as_f64()
        .ok_or_else(|| err("Estimativa inválida."))
}

fn message(role: JsValue, text: JsString) -> JsValue {
    obj(&[("role", role), ("text", text.into())])
}

/// Null asks the caller to display the localized context limit error.
#[wasm_bindgen]
pub fn voice_seed(
    chat: &JsValue,
    limit: f64,
    live: bool,
    extra: &JsValue,
    refs: &Array,
    estimate: &Function,
) -> Result<JsValue, JsValue> {
    let parts = Array::new();
    for part in [&get(&get(chat, "settings"), "system"), extra] {
        if part.is_truthy() {
            parts.push(part);
        }
    }
    let instructions = parts.join("\n\n");
    let Some(mut budget) = Budget::new(limit, tokens(estimate, &instructions)?, live) else {
        return Ok(JsValue::NULL);
    };
    let turns = arr(chat, "turns");
    let count = turns.length();
    let mut selected = Vec::new();
    let mut clipped = false;
    // Pins consume space first. Once a recent turn cannot fit, do not skip
    // over it and accidentally join two unrelated stretches of conversation.
    let source = chat.unchecked_ref::<SeedSource>();
    // The host collects pin indices in ascending order on the same snapshot.
    let pins: Vec<u32> = arr(chat, "pins")
        .iter()
        .map(|i| i.as_f64().unwrap_throw() as u32)
        .collect();
    for (i, pinned) in pins
        .iter()
        .copied()
        .map(|i| (i, true))
        .chain((0..count).rev().map(|i| (i, false)))
    {
        if !pinned && pins.binary_search(&i).is_ok() {
            continue;
        }
        let turn = turns.get(i);
        let projection = source.project(&turn)?;
        let pair = projection.messages();
        let mut cost = projection.weight() + 8. * f64::from(pair.length());
        if !pinned && i + 1 == count && cost > budget.remaining {
            // Drop files only if every spoken message survives the fallback.
            clipped = true;
            cost = 0.;
            for row in pair.iter() {
                let key = if get(&row, "role") == "user" {
                    "prompt"
                } else {
                    "answer"
                };
                let text = get(&get(&turn, key), "text");
                if text.unchecked_ref::<JsString>().trim().length() == 0 {
                    return Ok(JsValue::NULL);
                }
                cost += tokens(estimate, &text)? + 8.;
                put(&row, "text", text);
            }
            if cost > budget.remaining {
                return Ok(JsValue::NULL);
            }
        }
        if !budget.take(cost, pair.length() as usize) {
            if pinned {
                return Ok(JsValue::NULL);
            }
            break;
        }
        selected.push((i, pair));
    }
    let history = Array::new();
    for file in refs.iter() {
        if budget.slots == 0 {
            break;
        }
        if let Some(text) = document(&file) {
            if budget.take(tokens(estimate, &text)? + 8., 1) {
                history.push(&message("user".into(), text));
            }
        }
    }
    let included = history.length();
    let omitted = count - selected.len() as u32;
    if pins.is_empty() {
        selected.reverse();
    } else {
        selected.sort_unstable_by_key(|(i, _)| *i);
    }
    for (_, pair) in selected {
        for row in pair.iter() {
            history.push(&row);
        }
    }
    Ok(obj(&[
        ("instructions", instructions.into()),
        ("history", history.into()),
        ("remaining", budget.remaining.into()),
        ("clipped", clipped.into()),
        ("omitted", omitted.into()),
        ("included", included.into()),
    ]))
}

#[wasm_bindgen]
pub fn with_voice(chat: &JsValue, update: &JsValue) -> JsValue {
    let id = get(update, "id");
    let replace = |key, session| {
        let kept = Array::new();
        let rows = get(chat, key);
        if Array::is_array(&rows) {
            for row in rows.unchecked_ref::<Array>().iter() {
                if get(&row, session) != id {
                    kept.push(&row);
                }
            }
        }
        kept.concat(&arr(update, key))
    };
    let out = assign(chat);
    put(&out, "updated", Date::now());
    put(&out, "usageValid", false);
    put(&out, "expenses", replace("expenses", "session"));
    put(&out, "turns", replace("turns", "voiceSession"));
    out
}

#[derive(Default)]
struct Pair {
    user: JsString,
    ai: JsString,
    prefix: JsString,
    time: f64,
    has_item: bool,
    response: JsValue,
    events: Vec<JsValue>,
    transcription: Option<(JsValue, f64)>,
    usage: JsValue,
    previous: Option<Array>,
}

impl Pair {
    fn resume(&mut self) {
        if self.usage.is_truthy() {
            // Published turns can still hold the previous snapshot's array.
            let previous = self
                .previous
                .as_ref()
                .map(|a| a.slice_from(0))
                .unwrap_or_default();
            previous.push(&self.usage);
            self.previous = Some(previous);
        }
        self.usage = JsValue::UNDEFINED;
        self.prefix = if self.ai.length() > 0 {
            self.ai.trim_end().concat(&" ".into())
        } else {
            JsString::default()
        };
        self.ai = self.prefix.clone();
    }

    fn finish(&mut self, response: &JsValue) -> bool {
        let output = get(response, "output");
        if !Array::is_array(&output) {
            return false;
        }
        let parts = Array::new();
        let mut function_call = false;
        for row in output.unchecked_ref::<Array>().iter() {
            function_call |= get(&row, "type") == "function_call";
            let content = get(&row, "content");
            if Array::is_array(&content) {
                for part in content.unchecked_ref::<Array>().iter() {
                    let transcript = get(&part, "transcript");
                    if nullish(&transcript) {
                        parts.push(&get(&part, "text"));
                    } else {
                        parts.push(&transcript);
                    }
                }
            }
        }
        let text = parts.join("");
        if text.length() > 0 {
            self.ai = self.prefix.concat(&text);
        }
        function_call && get(response, "status") == "completed"
    }
}

#[wasm_bindgen]
pub struct VoiceJournal {
    id: JsValue,
    model: JsString,
    api: JsValue,
    live: bool,
    pairs: Vec<Pair>,
    items: Map,
    responses: Map,
    continuation: Option<usize>,
    pieces: Array,
    duration: JsValue,
}

#[wasm_bindgen]
impl VoiceJournal {
    #[wasm_bindgen(constructor)]
    pub fn new(model: JsString, id: JsValue, api: JsValue) -> Self {
        Self {
            live: crate::voice_flow::live_model(&model),
            model,
            id,
            api,
            pairs: Vec::new(),
            items: Map::new(),
            responses: Map::new(),
            continuation: None,
            pieces: Array::new(),
            duration: JsValue::UNDEFINED,
        }
    }

    pub fn record(&mut self, event: JsValue) -> Result<(), JsValue> {
        if self.live {
            self.snapshot(None)?;
        }
        let index = self
            .continuation
            .or_else(|| self.pairs.len().checked_sub(1))
            .unwrap_or_else(|| self.create());
        self.pairs[index].events.push(event);
        Ok(())
    }

    pub fn ingest(&mut self, event: &JsValue) -> Result<bool, JsValue> {
        let Some(kind) = get(event, "type").as_string() else {
            return Ok(false);
        };
        if self.live {
            return self.live_event(&kind, event);
        }
        match kind.as_str() {
            "input_audio_buffer.committed"
            | "conversation.item.input_audio_transcription.completed"
            | "conversation.item.input_audio_transcription.failed" => self.input(&kind, event),
            "response.created"
            | "response.done"
            | "response.output_audio_transcript.done"
            | "response.output_audio_transcript.delta"
            | "response.audio_transcript.done" => self.response(&kind, event),
            _ => Ok(false),
        }
    }

    pub fn snapshot(&mut self, fallback_seconds: Option<f64>) -> Result<JsValue, JsValue> {
        if self.live {
            self.rebuild_live();
        }
        let expenses = Array::new();
        let turns = Array::new();
        let expense = |model: &JsValue, usage: &JsValue, time: f64| {
            expenses.push(&obj(&[
                ("model", model.clone()),
                ("session", self.id.clone()),
                ("usage", usage.clone()),
                ("finishedAt", time.into()),
            ]));
        };
        for pair in &self.pairs {
            if let Some((usage, time)) = &pair.transcription {
                expense(&"gpt-transcribe".into(), usage, *time);
            }
            // A response may be billable even when no transcript survived.
            if pair.user.trim().length() == 0 && pair.ai.trim().length() == 0 {
                if let Some(previous) = &pair.previous {
                    for usage in previous.iter() {
                        expense(&self.model, &usage, pair.time);
                    }
                }
                if pair.usage.is_truthy() {
                    expense(&self.model, &pair.usage, pair.time);
                }
                continue;
            }
            let mut answer = call(&self.api, "newAnswer", &[&self.model])?;
            for event in &pair.events {
                answer = call(&self.api, "applyEvent", &[&answer, event, &0.into()])?;
            }
            put(&answer, "text", pair.ai.clone());
            put(&answer, "finishedAt", pair.time);
            put(&answer, "usage", pair.usage.clone());
            put(
                &answer,
                "priorUsage",
                pair.previous.clone().map(JsValue::from).unwrap_or_default(),
            );
            turns.push(&obj(&[
                ("voiceSession", self.id.clone()),
                ("prompt", message("user".into(), pair.user.clone())),
                ("answer", answer),
            ]));
        }
        if self.live {
            // The caller marks intermediate snapshots partial. Never mutate
            // the cumulative provider measurement through a returned object.
            if self.duration.is_truthy() {
                let usage = call(&self.api, "clone", &[&self.duration])?;
                expense(&self.model, &usage, Date::now());
            } else if let Some(seconds) = fallback_seconds.filter(|s| *s != 0. && !s.is_nan()) {
                let usage = call(&self.api, "timed", &[&seconds.into(), &JsValue::TRUE])?;
                expense(&self.model, &usage, Date::now());
            }
        }
        Ok(obj(&[
            ("id", self.id.clone()),
            ("turns", turns.into()),
            ("expenses", expenses.into()),
        ]))
    }
}

impl VoiceJournal {
    fn create(&mut self) -> usize {
        let index = self.pairs.len();
        self.pairs.push(Pair {
            time: Date::now(),
            ..Pair::default()
        });
        index
    }

    fn measure(&self, source: &JsValue) -> Result<JsValue, JsValue> {
        self.measure_usage(&get(source, "usage"))
    }

    fn measure_usage(&self, raw: &JsValue) -> Result<JsValue, JsValue> {
        call(&self.api, "measured", &[&"audio".into(), raw])
    }

    // A replay may report just the totals or correct one side of the response.
    // Carry forward a missing breakdown only for the same token count. Reuse
    // measured() to validate the combined totals and recompute partial status.
    fn response_usage(&self, response: &JsValue, previous: &JsValue) -> Result<JsValue, JsValue> {
        let raw = get(response, "usage");
        let fresh = self.measure_usage(&raw)?;
        if !fresh.is_truthy() || !previous.is_truthy() {
            return Ok(fresh);
        }
        let media = get(previous, "media");
        let unchanged = |field: &str| get(previous, field) == get(&fresh, field);
        let missing = |keys: &[&str]| {
            keys.iter()
                .map(|key| get(&raw, key))
                .find(|value| !nullish(value))
                .is_none_or(|details| {
                    !details.is_object()
                        || Object::keys(details.unchecked_ref::<Object>()).length() == 0
                })
        };
        let input = unchanged("input")
            && (nullish(&get(&raw, "cached_tokens")) || unchanged("cached"))
            && missing(&[
                "input_token_details",
                "input_tokens_details",
                "prompt_tokens_details",
            ]);
        let output = unchanged("output")
            && missing(&[
                "output_token_details",
                "output_tokens_details",
                "completion_tokens_details",
            ]);
        if input && output {
            return Ok(previous.clone());
        }
        if (!input && !output) || get(&media, "partial").is_truthy() {
            return Ok(fresh);
        }
        let merged = assign(&raw);
        if input {
            let cached = obj(&[
                ("audio_tokens", get(&media, "cachedAudio")),
                ("image_tokens", get(&media, "cachedImage")),
            ]);
            put(
                &merged,
                "input_token_details",
                obj(&[
                    ("audio_tokens", get(&media, "audio")),
                    ("image_tokens", get(&media, "image")),
                    ("cached_tokens", get(previous, "cached")),
                    ("cached_tokens_details", cached),
                ]),
            );
        }
        if output {
            put(
                &merged,
                "output_token_details",
                obj(&[
                    ("audio_tokens", get(&media, "outAudio")),
                    ("image_tokens", get(&media, "outImage")),
                ]),
            );
        }
        self.measure_usage(&merged)
    }

    fn live_event(&mut self, kind: &str, event: &JsValue) -> Result<bool, JsValue> {
        let user = match kind {
            "session.closed" | "session.usage.updated" => {
                let fresh = self.measure(event)?;
                // Live sessions are billed by duration. Token totals alone cannot
                // replace the previous meter or confirm the final checkpoint.
                if get(&get(&fresh, "media"), "seconds").is_undefined() {
                    return Ok(false);
                }
                self.duration = fresh;
                return Ok(true);
            }
            "session.input_transcript.delta" => true,
            "session.output_transcript.delta" => false,
            _ => return Ok(false),
        };
        let text = get(event, "delta");
        if !text.is_string() {
            return Ok(false);
        }
        let at = get(event, "start_ms")
            .as_f64()
            .unwrap_or_else(|| self.pieces.length() as f64);
        self.pieces.push(&obj(&[
            ("user", user.into()),
            ("text", text),
            ("at", at.into()),
        ]));
        Ok(true)
    }

    fn rebuild_live(&mut self) {
        // Keep JS stable sort semantics even for equal or non-finite times.
        self.pieces.sort_by(&mut |a, b| {
            let at = |p| get(p, "at").as_f64().unwrap_or_default();
            at(&a)
                .partial_cmp(&at(&b))
                .unwrap_or(std::cmp::Ordering::Equal) as i32
        });
        let mut count = 0;
        let mut last_ai = false;
        for i in 0..self.pieces.length() {
            let piece = self.pieces.get(i);
            let user = get(&piece, "user").is_truthy();
            if count == 0 || user && last_ai {
                if count == self.pairs.len() {
                    self.create();
                } else {
                    self.pairs[count].user = JsString::default();
                    self.pairs[count].ai = JsString::default();
                }
                count += 1;
            }
            let pair = &mut self.pairs[count - 1];
            let text = if user { &mut pair.user } else { &mut pair.ai };
            *text = text.concat(&get(&piece, "text"));
            last_ai = !user;
        }
        self.pairs.truncate(count);
    }

    fn input(&mut self, kind: &str, event: &JsValue) -> Result<bool, JsValue> {
        let commit = kind == "input_audio_buffer.committed";
        if commit {
            self.continuation = None;
        }
        let item = get(event, "item_id");
        let index = self
            .items
            .get(&item)
            .as_f64()
            .map(|n| n as usize)
            .or_else(|| {
                self.pairs
                    .iter()
                    .position(|p| !p.has_item && p.user.length() == 0)
            })
            .unwrap_or_else(|| self.create());
        if item.is_string() && item.is_truthy() {
            self.pairs[index].has_item = true;
            self.items.set(&item, &index.into());
        }
        if commit {
            return Ok(false);
        }
        let transcript = get(event, "transcript");
        if transcript.is_string() {
            self.pairs[index].user = transcript.unchecked_into();
        }
        if kind == "conversation.item.input_audio_transcription.completed" {
            let mut usage = self.measure(event)?;
            let transcription = &mut self.pairs[index].transcription;
            // Duration and token totals may arrive separately for the same item.
            if let Some((previous, _)) = transcription.as_ref() {
                let media = get(&usage, "media");
                let old = get(previous, "media");
                if media.is_truthy() && old.is_truthy() {
                    let raw = get(event, "usage");
                    let duration_only = nullish(&get(&raw, "input_tokens"))
                        && nullish(&get(&raw, "prompt_tokens"))
                        && nullish(&get(&raw, "output_tokens"))
                        && nullish(&get(&raw, "completion_tokens"));
                    if duration_only {
                        // Keep previously published snapshots immutable when a
                        // revised duration arrives without the token breakdown.
                        usage = assign(previous);
                        let combined = assign(&old);
                        put(&combined, "seconds", get(&media, "seconds"));
                        put(&combined, "paused", get(&media, "paused"));
                        put(&usage, "media", combined);
                    } else if get(&media, "seconds").is_undefined()
                        && !get(&old, "seconds").is_undefined()
                    {
                        for field in ["seconds", "paused"] {
                            put(&media, field, get(&old, field));
                        }
                    }
                }
            }
            if usage.is_truthy() || transcription.is_none() {
                *transcription = Some((usage, Date::now()));
            }
        }
        Ok(true)
    }

    fn response(&mut self, kind: &str, event: &JsValue) -> Result<bool, JsValue> {
        let mut response = get(event, "response");
        if !response.is_object() || Array::is_array(&response) {
            response = JsValue::UNDEFINED;
        }
        let mut key = get(event, "response_id");
        if nullish(&key) {
            key = get(&response, "id");
        }
        if !nullish(&key) && !key.is_string() {
            key = call(&self.api, "string", &[&key])?;
        }
        // Old response IDs still point at this pair. Ignore their late deltas
        // once a subsequent tool response has taken over the turn.
        let mut index = self.responses.get(&key).as_f64().map(|n| n as usize);
        if key.is_truthy() && index.is_none() {
            if let Some(previous) = self.continuation.take() {
                self.pairs[previous].resume();
                self.pairs[previous].response = key.clone();
                index = Some(previous);
            }
        }
        let index = index
            .or_else(|| self.pairs.iter().rposition(|p| !p.response.is_truthy()))
            .unwrap_or_else(|| self.create());
        let pair = &mut self.pairs[index];
        if key.is_truthy() {
            if pair.response.is_truthy() && pair.response != key {
                return Ok(false);
            }
            self.responses.set(&key, &index.into());
            pair.response = key;
        }
        if kind == "response.created" {
            return Ok(false);
        }
        let delta = get(event, "delta");
        if delta.is_string() {
            pair.ai = pair.ai.concat(&delta);
        }
        let transcript = get(event, "transcript");
        if transcript.is_string() {
            pair.ai = pair.prefix.concat(&transcript);
        }
        if kind == "response.done" {
            // A completion can be replayed under another event ID without usage.
            // A new response in the same turn already resets usage in Pair::resume.
            let usage = self.response_usage(&response, &self.pairs[index].usage)?;
            if usage.is_truthy() {
                self.pairs[index].usage = usage;
            }
            if self.pairs[index].finish(&response) && index + 1 == self.pairs.len() {
                self.continuation = Some(index);
            }
        }
        self.pairs[index].time = Date::now();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::Budget;

    #[test]
    fn instructions_count_before_the_live_ceiling() {
        let budget = Budget::new(12_500., 2_600., true).unwrap();
        assert_eq!(budget.remaining, 7_400.);
    }

    #[test]
    fn instructions_above_the_rounded_budget_are_rejected() {
        assert!(Budget::new(11., 9., false).is_none());
    }

    #[test]
    fn a_rejected_pair_leaves_room_for_one_reference() {
        let mut budget = Budget::new(50_000., 0., true).unwrap();
        assert!(budget.take(7_480., 127));
        assert!(!budget.take(18., 2));
        assert!(!budget.take(21., 1));
        assert!(budget.take(20., 1));
        assert_eq!((budget.remaining, budget.slots), (0., 0));
    }
}
