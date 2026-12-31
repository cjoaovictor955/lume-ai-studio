//! Per-request numeric state only. Immutable messages, attachments, and lazy
//! search indexes stay in JS, including when a draft is edited repeatedly.
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn context_reserve(requested: Option<f64>, anthropic: bool, max_output: f64) -> f64 {
    requested.unwrap_or(if anthropic {
        max_output.min(16_384.)
    } else {
        0.
    })
}

// Use the same binary64 arithmetic as the window selector. In particular,
// negative room after mandatory pins must not wrap or saturate to zero.
#[wasm_bindgen]
#[derive(Default)]
pub struct ContextPlan {
    context: f64,
    hard: f64,
    max_bytes: f64,
    compact: bool,
    history_bytes: f64,
    raw_history: f64,
    base: f64,
    before_extras: f64,
    prefix_tokens: f64,
    prefix_bytes: f64,
    research_left: f64,
    #[wasm_bindgen(readonly)]
    pub budget: f64,
    #[wasm_bindgen(readonly)]
    pub raw_input: f64,
    #[wasm_bindgen(readonly)]
    pub full: f64,
    #[wasm_bindgen(readonly)]
    pub tokens: f64,
    #[wasm_bindgen(readonly)]
    pub bytes: f64,
    #[wasm_bindgen(readonly)]
    pub available: f64,
    #[wasm_bindgen(readonly)]
    pub byte_limit: f64,
    #[wasm_bindgen(readonly)]
    pub calibrated: bool,
    #[wasm_bindgen(readonly)]
    pub needs_choice: bool,
    #[wasm_bindgen(readonly)]
    pub web_notes: u32,
    #[wasm_bindgen(readonly)]
    pub draft_tokens: f64,
}

fn text_limit(tokens: f64, bytes: f64) -> f64 {
    (tokens * crate::CHARS_PER_TOKEN).min(bytes / 2.).floor()
}

#[wasm_bindgen]
impl ContextPlan {
    #[wasm_bindgen(constructor)]
    pub fn new(context: f64, reserved: f64, ceiling: f64, max_bytes: f64, compact: bool) -> Self {
        let hard = (context - reserved).min(ceiling);
        let normal = (context * 0.85).floor().min(hard).max(0.);
        Self {
            context,
            hard,
            max_bytes,
            compact,
            budget: if compact { normal.min(32_000.) } else { normal },
            research_left: 4800.,
            ..Self::default()
        }
    }

    pub fn measure(
        &mut self,
        system: f64,
        prompt: f64,
        has_prompt: bool,
        bytes: f64,
        history: f64,
        history_bytes: f64,
    ) {
        self.draft_tokens = prompt + if has_prompt { 4. } else { 0. };
        self.base = system + self.draft_tokens;
        self.raw_input = self.base + history;
        self.raw_history = system + history;
        self.history_bytes = history_bytes;
        self.full = self.raw_input;
        self.tokens = self.base;
        self.bytes = bytes;
    }

    /// Only a complete replay can use the provider's measured prompt cost.
    /// Cached input still occupies space. Hidden output does not.
    pub fn calibrate(&mut self, basis: f64, local: f64, input: f64, visible: Option<f64>) {
        if self.raw_history != basis + local + 4. {
            return;
        }
        let replay = input + visible.unwrap_or(local) + 4.;
        if replay.fract() == 0. && replay <= self.context && replay <= 9_007_199_254_740_991. {
            self.full = self.raw_input + (replay - self.raw_history);
            self.calibrated = true;
        }
    }

    /// Return true only when the caller must run the window selector.
    pub fn choose(&mut self, rolling: bool, has_history: bool) -> bool {
        let full_bytes = self.bytes + self.history_bytes;
        if has_history && (self.full > self.budget || full_bytes > self.max_bytes) {
            if self.compact || rolling {
                return true;
            }
            self.needs_choice = true;
        }
        self.selected(self.full, full_bytes, 0.);
        false
    }

    /// Reserve the partial-history notice before ranking. An empty message
    /// pair costs eight tokens, so a smaller window only needs the pins.
    pub fn rank(&mut self, notice: f64, bytes: f64) -> bool {
        self.available = self.budget - notice;
        self.byte_limit = self.max_bytes - bytes;
        self.compact && self.tokens + 8. <= self.available && self.bytes <= self.byte_limit
    }

    pub fn selected(&mut self, tokens: f64, bytes: f64, reserve: f64) -> f64 {
        self.tokens = tokens;
        self.bytes = bytes;
        self.before_extras = tokens;
        text_limit(reserve, self.byte_limit - bytes)
    }

    pub fn excerpt(&mut self, cost: f64, bytes: f64) -> bool {
        if self.tokens + cost <= self.available && self.bytes + bytes <= self.byte_limit {
            self.prefix_tokens = cost;
            self.prefix_bytes = bytes;
            return true;
        }
        false
    }

    pub fn notice(&mut self, cost: f64, bytes: f64) -> bool {
        if self.tokens + self.prefix_tokens + cost <= self.budget
            && self.bytes + self.prefix_bytes + bytes <= self.max_bytes
        {
            self.prefix_bytes += bytes;
            return true;
        }
        false
    }

    /// Headers, PDF and image costs are fixed. Re-round only the combined
    /// weighted text, including the bodies of all attached text files.
    pub fn prefix_text(&mut self, chars: f64, prefix: f64) {
        self.prefix(crate::estimate_tokens(chars + prefix) - crate::estimate_tokens(chars));
    }

    fn prefix(&mut self, extra: f64) {
        self.tokens += extra;
        self.bytes += self.prefix_bytes;
    }

    pub fn append(&mut self, cost: f64, bytes: f64, research_chars: f64) -> bool {
        if self.tokens + cost > self.budget || self.bytes + bytes > self.max_bytes {
            return false;
        }
        self.tokens += cost;
        self.bytes += bytes;
        if research_chars > 0. {
            self.research_left -= research_chars;
            self.web_notes += 1;
        }
        true
    }

    pub fn research_limit(&self) -> f64 {
        text_limit(self.budget - self.tokens, self.remaining_bytes())
            .min(self.research_left)
            .min(1200.)
    }

    pub fn input_room(&self) -> f64 {
        if self.bytes >= self.max_bytes {
            0.
        } else {
            (self.budget - self.tokens).max(0.)
        }
    }

    pub fn history_tokens(&self) -> f64 {
        self.before_extras - self.base
    }

    pub fn extra_tokens(&self) -> f64 {
        self.tokens - self.before_extras
    }

    pub fn remaining_bytes(&self) -> f64 {
        self.max_bytes - self.bytes
    }

    pub fn too_large(&self) -> bool {
        self.bytes > self.max_bytes || self.tokens > self.hard
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn soft_overflow_requires_choice_before_hard_rejection() {
        let mut p = ContextPlan::new(1000., 100., f64::INFINITY, 1000., false);
        p.measure(0., 846., true, 50., 1., 10.);
        assert!(!p.choose(false, true));
        assert!(p.needs_choice);
        assert!(!p.too_large());
        assert_eq!(p.input_room(), 0.);
    }

    #[test]
    fn stale_or_oversized_replay_cannot_change_raw_history() {
        let mut p = ContextPlan::new(1000., 0., 900., 1000., false);
        p.measure(7., 2., true, 50., 53., 10.);
        p.calibrate(35., 20., 800., Some(10.));
        p.calibrate(36., 20., 990., Some(10.));
        assert_eq!(p.full, 66.);
        assert!(!p.calibrated);
        p.calibrate(36., 20., 800., None);
        assert_eq!(p.full, 830.);
        assert!(p.calibrated);
    }

    #[test]
    fn selection_reserves_notice_and_respects_bytes_even_when_tokens_fit() {
        let mut p = ContextPlan::new(100_000., 0., f64::INFINITY, 500., true);
        p.measure(5., 1., true, 40., 40_000., 560.);
        assert!(p.choose(false, true));
        assert!(p.rank(20., 100.));
        assert_eq!(p.budget, 32_000.);
        assert_eq!(p.selected(100., 320., 100.), 40.);
        assert!(!p.excerpt(10., 81.));
        assert!(p.excerpt(10., 80.));
        assert!(p.notice(20., 100.));
        p.prefix(29.);
        assert_eq!(p.tokens, 129.);
        assert_eq!(p.input_room(), 0.);
        assert!(!p.too_large());
    }

    #[test]
    fn text_prefix_shares_the_partial_token_of_an_attachment() {
        let mut p = ContextPlan::default();
        p.prefix_text(3.25, 0.25);
        assert_eq!(p.tokens, 0.);
        p.prefix_text(3.25, 0.5);
        assert_eq!(p.tokens, 1.);
    }

    #[test]
    fn failed_note_does_not_spend_research_quota() {
        let mut p = ContextPlan::new(10_000., 0., f64::INFINITY, 20_000., false);
        p.measure(0., 0., false, 0., 40., 20.);
        assert!(!p.choose(false, true));
        assert!(!p.append(10., 20_000., 1200.));
        for _ in 0..4 {
            assert_eq!(p.research_limit(), 1200.);
            assert!(p.append(350., 2400., 1200.));
        }
        assert_eq!(p.research_limit(), 0.);
        assert_eq!(p.web_notes, 4);
    }
}
