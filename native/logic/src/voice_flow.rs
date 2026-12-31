//! Synchronous voice protocol. The host controls the data channel, microphone,
//! callbacks, clocks and cancellation. Transcripts and IDs stay as JS strings.
use js_sys::{Array, JsString, Set};
use wasm_bindgen::prelude::*;

use crate::{get, obj};

const COMPLETE: &str = "conversation.item.input_audio_transcription.completed";
const FAILED: &str = "conversation.item.input_audio_transcription.failed";
const INPUT: &str = "session.input_transcript.delta";
const OUTPUT: &str = "session.output_transcript.delta";
const COMMITTED: &str = "input_audio_buffer.committed";

pub(crate) fn live_model(model: &JsString) -> bool {
    model.starts_with("gpt-live-1.", 0)
}

fn record(value: &JsValue) -> bool {
    value.is_object() && !Array::is_array(value)
}

#[wasm_bindgen]
pub fn voice_caption(event: &JsValue) -> JsValue {
    if !record(event) {
        return JsValue::UNDEFINED;
    }
    let kind = get(event, "type").as_string();
    let (speaker, fragment) = match kind.as_deref() {
        Some(INPUT) => ("user", true),
        Some(OUTPUT) => ("ai", true),
        Some(COMPLETE) => ("user", false),
        Some("response.output_audio_transcript.done" | "response.audio_transcript.done") => {
            ("ai", false)
        }
        _ => return JsValue::UNDEFINED,
    };
    let text = get(event, if fragment { "delta" } else { "transcript" });
    if !text.is_string() {
        return JsValue::UNDEFINED;
    }
    obj(&[
        ("speaker", speaker.into()),
        ("text", text),
        ("fragment", fragment.into()),
    ])
}

struct Activity {
    phase: &'static str,
    quiet: u8,
}

impl Activity {
    fn event(&mut self, kind: &str) -> Option<&'static str> {
        self.phase = match kind {
            "input_audio_buffer.speech_started" | INPUT => "hear",
            COMMITTED | "response.created" => "think",
            "output_audio_buffer.started" | OUTPUT | "response.output_audio_transcript.delta" => {
                self.quiet = 0;
                "speak"
            }
            "output_audio_buffer.stopped" | "output_audio_buffer.cleared" => "listen",
            "response.done" if self.phase == "think" => "listen",
            _ => return None,
        };
        Some(self.phase)
    }

    // Live has no output_audio_buffer.stopped event.
    fn silence(&mut self, level: f64) -> bool {
        self.quiet = if level < 0.005 { self.quiet + 1 } else { 0 };
        if self.quiet < 9 {
            return false;
        }
        self.quiet = 0;
        self.phase = "listen";
        true
    }
}

#[wasm_bindgen]
pub struct VoiceFlow {
    #[wasm_bindgen(readonly)]
    pub live: bool,
    #[wasm_bindgen(readonly)]
    pub dictation: bool,
    #[wasm_bindgen(readonly)]
    pub finishing: bool,
    finalized: bool,
    last_seed: JsValue,
    seen: Set,
    inputs: Set,
    responses: Set,
    activity: Activity,
}

#[wasm_bindgen]
impl VoiceFlow {
    #[wasm_bindgen(constructor)]
    pub fn new(model: &JsString) -> Self {
        Self {
            live: live_model(model),
            dictation: model == "gpt-live-transcribe",
            finishing: false,
            finalized: false,
            last_seed: JsValue::UNDEFINED,
            seen: Set::default(),
            inputs: Set::default(),
            responses: Set::default(),
            activity: Activity {
                phase: "listen",
                quiet: 0,
            },
        }
    }

    /// No queue means capture can start immediately. For Realtime, wait for
    /// the final item actually sent, even if channel backpressure delayed it.
    pub fn history(&self, history: &JsValue) -> JsValue {
        if self.live || self.dictation || !Array::is_array(history) {
            return JsValue::UNDEFINED;
        }
        let history = history.unchecked_ref::<Array>();
        if history.length() == 0 {
            return JsValue::UNDEFINED;
        }
        let queue = Array::new();
        for message in history.iter() {
            let text = get(&message, "text").unchecked_into::<JsString>();
            let length = text.length();
            let mut start = 0;
            while start < length {
                let mut end = (start + 10_000).min(length);
                if end < length && (text.char_code_at(end - 1) as u16 & 0xfc00) == 0xd800 {
                    end -= 1;
                }
                queue.push(&obj(&[
                    ("role", get(&message, "role")),
                    ("text", text.slice(start, end).into()),
                ]));
                start = end;
            }
        }
        queue.into()
    }

    pub fn await_seed(&mut self, id: JsValue) {
        self.last_seed = id;
    }

    /// Only the journal validates measured usage. An empty or malformed
    /// session.closed payload must leave the last estimate provisional.
    pub fn confirm_usage(&mut self) {
        self.finalized = true;
    }

    /// A missing checkpoint skips the write. A true value marks provisional usage.
    pub fn checkpoint(&self, dirty: bool, aborted: bool, started: bool) -> Option<bool> {
        // A confirmed session.closed was already saved before the host's
        // teardown abort. Only a provisional session needs a fallback write.
        let interrupted = self.live && aborted && started && !self.finalized;
        if self.dictation || !(dirty || interrupted) {
            return None;
        }
        Some(self.live && !self.finalized)
    }

    pub fn speaking(&self) -> bool {
        self.activity.phase == "speak"
    }

    pub fn silence(&mut self, level: f64) -> bool {
        self.live && self.speaking() && self.activity.silence(level)
    }

    /// Wait for committed speech and the corresponding response independently.
    pub fn drained(&self) -> bool {
        self.finishing
            && !self.live
            && !self.dictation
            && self.inputs.size() == 0
            && self.responses.size() == 0
    }

    pub fn finish(&mut self) -> u32 {
        self.finishing = true;
        if self.live {
            15_000
        } else if self.dictation {
            10_000
        } else if self.drained() {
            0
        } else {
            4_000
        }
    }

    pub fn receive(&mut self, event: &JsValue) -> JsValue {
        let id = get(event, "event_id");
        if id.is_string() {
            if self.seen.has(&id) {
                return JsValue::UNDEFINED;
            }
            self.seen.add(&id);
        }
        let kind = get(event, "type").as_string().unwrap_or_default();
        let kind = kind.as_str();
        if kind == "error" {
            return "error".into();
        }
        if !self.last_seed.is_undefined()
            && matches!(
                kind,
                "conversation.item.added" | "conversation.item.created" | "conversation.item.done"
            )
        {
            let item = get(event, "item");
            if record(&item) && get(&item, "id") == self.last_seed {
                self.last_seed = JsValue::UNDEFINED;
                return "ready".into();
            }
        }
        if self.dictation {
            let complete = match kind {
                FAILED => return "error".into(),
                COMPLETE => true,
                "conversation.item.input_audio_transcription.delta" => false,
                _ => return JsValue::UNDEFINED,
            };
            let text = get(event, if complete { "transcript" } else { "delta" });
            if !text.is_string() {
                return JsValue::UNDEFINED;
            }
            return obj(&[("text", text), ("complete", complete.into())]);
        }
        match kind {
            COMMITTED | COMPLETE | FAILED => {
                let item = get(event, "item_id");
                if item.is_string() {
                    if kind == COMMITTED {
                        self.inputs.add(&item);
                    } else {
                        self.inputs.delete(&item);
                    }
                }
            }
            "response.created" | "response.done" => {
                let response = get(event, "response");
                let id = get(&response, "id");
                if record(&response) && id.is_string() {
                    if kind == "response.created" {
                        self.responses.add(&id);
                    } else {
                        self.responses.delete(&id);
                    }
                }
            }
            _ => {}
        }
        let phase = if self.finishing {
            None
        } else {
            self.activity.event(kind)
        };
        obj(&[
            ("phase", phase.map(JsValue::from).unwrap_or_default()),
            ("delta", kind.ends_with(".delta").into()),
            ("closed", (kind == "session.closed").into()),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::{Activity, OUTPUT};

    #[test]
    fn late_response_completion_does_not_interrupt_playback() {
        let mut activity = Activity {
            phase: "listen",
            quiet: 0,
        };
        assert_eq!(activity.event("response.created"), Some("think"));
        assert_eq!(activity.event("response.done"), Some("listen"));
        assert_eq!(activity.event(OUTPUT), Some("speak"));
        assert_eq!(activity.event("response.done"), None);
        assert_eq!(activity.phase, "speak");
    }

    #[test]
    fn live_needs_nine_consecutive_quiet_samples_after_the_last_delta() {
        let mut activity = Activity {
            phase: "speak",
            quiet: 0,
        };
        for _ in 0..8 {
            assert!(!activity.silence(0.004));
        }
        assert!(!activity.silence(0.005));
        assert!(!activity.silence(0.));
        activity.event(OUTPUT);
        for _ in 0..8 {
            assert!(!activity.silence(0.));
        }
        assert!(activity.silence(0.));
        assert_eq!(activity.phase, "listen");
    }
}
