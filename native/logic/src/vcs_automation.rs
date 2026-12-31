//! One plan per lookup or chat. Files, action callbacks and live grants stay in JS.
use js_sys::{Array, JsString};
use std::collections::BTreeSet;
use wasm_bindgen::prelude::*;

use crate::{get, obj, text_len};

#[wasm_bindgen]
extern "C" {
    // Preserve individual UTF-16 units, including unmatched surrogates.
    #[wasm_bindgen(js_namespace = JSON, js_name = parse, catch)]
    fn parse_args(raw: &JsString) -> Result<JsValue, JsValue>;
}

struct Candidate {
    score: f64,
    cost: f64,
    bytes: f64,
}

#[wasm_bindgen]
pub struct VcsReferencePlan {
    budget: f64,
    space: f64,
    selective: bool,
    document_score: f64,
    candidates: Vec<Candidate>,
    used: f64,
    total_bytes: f64,
}

#[wasm_bindgen]
impl VcsReferencePlan {
    #[wasm_bindgen(constructor)]
    pub fn new(remaining: f64, space: f64, selective: bool) -> Self {
        let budget = (remaining * 0.4).floor();
        Self {
            budget: if budget < 0. { 0. } else { budget },
            space,
            selective,
            document_score: 0.,
            candidates: Vec::new(),
            used: 0.,
            total_bytes: 0.,
        }
    }

    /// A matching filename is sufficient even in a selective lookup.
    pub fn document(&mut self, rank: f64) -> bool {
        self.document_score = rank * 5.;
        self.selective && self.document_score == 0.
    }

    pub fn count(&self) -> usize {
        self.candidates.len()
    }

    /// Return the insertion index only after both budgets permit the replacement.
    pub fn offer(&mut self, rank: f64, estimate: f64, bytes: f64) -> Option<u32> {
        let cost = estimate + 8.;
        if cost > self.budget || bytes > self.space {
            return None;
        }
        let score = self.document_score + rank;
        let mut keep = self.count();
        let mut next_cost = self.used + cost;
        let mut next_bytes = self.total_bytes + bytes;
        while next_cost > self.budget || next_bytes > self.space {
            let last = self.candidates[..keep].last()?;
            if last.score >= score {
                return None;
            }
            next_cost -= last.cost;
            next_bytes -= last.bytes;
            keep -= 1;
        }
        self.candidates.truncate(keep);
        let index = self.candidates.partition_point(|c| c.score >= score);
        self.candidates
            .insert(index, Candidate { score, cost, bytes });
        self.used = next_cost;
        self.total_bytes = next_bytes;
        Some(index as u32)
    }
}

#[wasm_bindgen]
#[derive(Debug, PartialEq, Eq)]
pub enum VcsExecution {
    Skip,
    Once,
    Repeatable,
}

#[wasm_bindgen]
#[derive(Debug, PartialEq, Eq)]
pub enum VcsRound {
    Interrupted,
    Done,
    Actions,
}

#[derive(Default)]
struct ResultWindow {
    room: f64,
    space: f64,
    fixed: f64,
    chars: f64,
    retained: u32,
}

#[wasm_bindgen]
#[derive(Default)]
pub struct VcsActionPlan {
    original_tokens: f64,
    original_bytes: f64,
    action_limit: u32,
    round_limit: u32,
    seen: BTreeSet<String>,
    repeated: BTreeSet<String>,
    window: ResultWindow,
    calls: Vec<JsValue>,
    warned: bool,
    reported: bool,
    missing: bool,
    #[wasm_bindgen(readonly)]
    pub round: u32,
    #[wasm_bindgen(readonly)]
    pub used: u32,
    #[wasm_bindgen(readonly)]
    pub measured: bool,
    #[wasm_bindgen(readonly)]
    pub prior: f64,
    #[wasm_bindgen(readonly)]
    pub partial: bool,
}

#[wasm_bindgen]
impl VcsActionPlan {
    #[wasm_bindgen(constructor)]
    pub fn new(
        cost: f64,
        bytes: f64,
        has_system: bool,
        action_limit: u32,
        round_limit: u32,
    ) -> Self {
        Self {
            original_tokens: cost + if has_system { 4. } else { 0. },
            original_bytes: bytes,
            action_limit,
            round_limit,
            ..Self::default()
        }
    }

    pub fn message(&mut self, cost: f64, bytes: f64) {
        self.original_tokens += cost + 4.;
        self.original_bytes += bytes;
    }

    // Keep the checks separate: an exhausted round never reads the live action limit.
    pub fn can_offer_round(&self, live_limit: u32) -> bool {
        self.round < self.round_limit.min(live_limit)
    }

    pub fn can_act(&self, live_limit: Option<u32>) -> bool {
        self.used
            < self
                .action_limit
                .min(live_limit.unwrap_or(self.action_limit))
    }

    pub fn start_round(
        &mut self,
        context: f64,
        reserve: f64,
        max_bytes: f64,
        schema_cost: f64,
        schema_bytes: f64,
        has_results: bool,
    ) {
        self.calls.clear();
        self.warned = false;
        self.window = ResultWindow::default();
        // Leave ordinary chat limits to the client when there are no tools or results.
        if has_results || schema_cost != 0. || schema_bytes != 0. {
            self.window.room = context - reserve - self.original_tokens - schema_cost;
            self.window.space = max_bytes - self.original_bytes - schema_bytes;
        }
    }

    pub fn fits(&self, cost: f64, bytes: f64) -> bool {
        !(cost > self.window.room || bytes > self.window.space)
    }

    /// Only a full window needs individual files, newest first. Binary and header
    /// costs add directly, but the retained text is rounded once for the whole suffix.
    pub fn retain(&mut self, cost: f64, bytes: f64, chars: f64) -> bool {
        let fixed = self.window.fixed + (cost - crate::estimate_tokens(chars));
        let combined = self.window.chars + chars;
        if !self.fits(fixed + crate::estimate_tokens(combined), bytes) {
            return false;
        }
        self.window.fixed = fixed;
        self.window.chars = combined;
        self.window.space -= bytes;
        self.window.retained += 1;
        true
    }

    pub fn dropped(&self, total: u32) -> Option<u32> {
        if self.window.retained == 0 {
            return None;
        }
        total.checked_sub(self.window.retained)
    }

    pub fn invoke(&mut self, call: JsValue) -> bool {
        let args = get(&call, "args");
        if !args.is_string() || text_len(&args) > 65_536 || self.calls.len() >= 8 {
            return false;
        }
        self.calls.push(call);
        true
    }

    pub fn warning(&mut self) {
        self.warned = true;
    }

    pub fn usage(&mut self, output: f64) {
        self.reported = true;
        self.prior += output;
    }

    pub fn finish_round(&mut self, partial: bool) -> VcsRound {
        self.round += 1;
        self.missing |= !self.reported;
        self.measured |= self.reported;
        self.partial |= partial || (self.measured && self.missing);
        self.reported = false;
        if self.calls.is_empty() {
            VcsRound::Done
        } else if self.warned {
            VcsRound::Interrupted
        } else {
            VcsRound::Actions
        }
    }

    /// Validate the entire batch before any action. Undefined means malformed
    /// JSON, null means a parsed value that is not an argument record.
    pub fn begin_batch(&mut self) -> JsValue {
        let batch = Array::new();
        self.repeated.clear();
        for call in self.calls.drain(..) {
            let raw = get(&call, "args");
            let Ok(args) = parse_args(raw.unchecked_ref()) else {
                return JsValue::UNDEFINED;
            };
            if !args.is_object() || Array::is_array(&args) {
                return JsValue::NULL;
            }
            let name = get(&call, "name");
            if let Some(key) = name.as_string() {
                self.repeated.insert(key);
            }
            batch.push(&obj(&[("name", name), ("args", args)]));
        }
        batch.into()
    }

    /// Signatures use JS serialization so key order and escaping stay unchanged.
    pub fn take(&mut self, name: &str, signature: String) -> VcsExecution {
        if !self.seen.insert(signature) {
            return VcsExecution::Skip;
        }
        self.repeated.remove(name);
        self.used += 1;
        if name.starts_with("lume_catalog_")
            || name.starts_with("lume_document_")
            || name.starts_with("lume_mcp_")
        {
            VcsExecution::Repeatable
        } else {
            VcsExecution::Once
        }
    }

    /// A looping tool is retired only when the entire batch repeats earlier calls.
    pub fn repeated(&mut self) -> Vec<String> {
        std::mem::take(&mut self.repeated).into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn equal_ranks_keep_source_order_and_cannot_evict_each_other() {
        let mut plan = VcsReferencePlan::new(51., 100., false);
        assert_eq!(plan.offer(1., 2., 5.), Some(0));
        assert_eq!(plan.offer(1., 2., 5.), Some(1));
        assert_eq!(plan.offer(1., 0., 5.), None);
    }

    #[test]
    fn failed_eviction_leaves_both_budgets_and_the_tail_intact() {
        let mut plan = VcsReferencePlan::new(100., 20., false);
        assert_eq!(plan.offer(3., 10., 10.), Some(0));
        assert_eq!(plan.offer(1., 10., 10.), Some(1));
        assert_eq!(plan.offer(2., 0., 11.), None);
        assert_eq!(plan.offer(0., 0., 1.), None);
        assert_eq!(plan.offer(2., 14., 10.), Some(1));
        assert_eq!(plan.count(), 2);
    }

    #[test]
    fn matched_filenames_outweigh_weaker_passages() {
        let mut plan = VcsReferencePlan::new(100., 20., true);
        assert!(plan.document(0.));
        assert_eq!(plan.offer(2., 1., 10.), Some(0));
        assert_eq!(plan.offer(3., 1., 10.), Some(0));
        assert!(!plan.document(1.));
        assert_eq!(plan.offer(0., 1., 18.), Some(0));
        assert_eq!(plan.count(), 1);
    }

    #[test]
    fn prompt_history_schema_and_reserve_reduce_room_before_results() {
        let mut plan = VcsActionPlan::new(10., 12., true, 6, 3);
        plan.message(10., 20.);
        plan.start_round(100., 20., 80., 12., 13., true);
        assert!(plan.fits(40., 35.));
        assert!(!plan.fits(41., 35.));
        assert!(!plan.fits(40., 36.));
    }

    #[test]
    fn compaction_keeps_the_longest_suffix_rounding_combined_text_once() {
        let mut plan = VcsActionPlan::new(0., 0., false, 6, 3);
        let files = [1024., 500., 0., 6., 20., 1., 7., 30., 2.];
        let mut compact = |tokens, bytes| {
            plan.start_round(tokens, 0., bytes, 0., 0., true);
            for file in files.rchunks_exact(3) {
                if !plan.retain(file[0], file[1], file[2]) {
                    break;
                }
            }
            plan.dropped(3)
        };
        assert_eq!(compact(12., 50.), Some(1));
        assert_eq!(compact(12., 49.), Some(2));
        assert_eq!(compact(6., 1000.), None);
    }

    #[test]
    fn schema_alone_can_exceed_the_window() {
        let mut plan = VcsActionPlan::new(0., 0., false, 6, 3);
        plan.start_round(10., 0., 100., 11., 20., false);
        assert!(!plan.fits(0., 0.));
        assert_eq!(plan.dropped(0), None);
        plan.start_round(10., 0., 100., 10., 20., false);
        assert!(plan.fits(0., 0.));
        plan.start_round(10., 11., 100., 0., 0., false);
        assert!(plan.fits(0., 0.));
    }

    #[test]
    fn warnings_only_interrupt_a_round_with_pending_calls() {
        let mut plan = VcsActionPlan::new(0., 0., false, 6, 3);
        plan.warning();
        assert_eq!(plan.finish_round(false), VcsRound::Done);
        plan.start_round(100., 0., 100., 0., 0., false);
        plan.calls.push(JsValue::NULL);
        assert_eq!(plan.finish_round(false), VcsRound::Actions);
        plan.start_round(100., 0., 100., 0., 0., false);
        plan.calls.push(JsValue::NULL);
        plan.warning();
        assert_eq!(plan.finish_round(false), VcsRound::Interrupted);
    }

    #[test]
    fn live_limits_can_shorten_but_never_extend_a_session() {
        let mut plan = VcsActionPlan::new(0., 0., false, 1, 1);
        assert!(!plan.can_offer_round(0));
        assert!(!plan.can_act(Some(0)));
        assert!(plan.can_offer_round(1));
        assert!(plan.can_act(None));
        plan.finish_round(false);
        assert!(!plan.can_offer_round(2));
        assert_eq!(
            plan.take("lume_skill_0", "first".into()),
            VcsExecution::Once
        );
        assert!(!plan.can_act(Some(2)));
        assert!(!plan.can_act(None));
    }

    #[test]
    fn new_arguments_in_a_batch_keep_a_reusable_tool_available() {
        let mut plan = VcsActionPlan::new(0., 0., false, 6, 3);
        let name = "lume_document_0";
        plan.repeated.insert(name.into());
        assert_eq!(plan.take(name, "first".into()), VcsExecution::Repeatable);
        plan.repeated.insert(name.into());
        assert_eq!(plan.take(name, "first".into()), VcsExecution::Skip);
        assert_eq!(plan.take(name, "second".into()), VcsExecution::Repeatable);
        assert!(plan.repeated().is_empty());
        assert_eq!(plan.used, 2);
        plan.repeated.insert(name.into());
        assert_eq!(plan.take(name, "first".into()), VcsExecution::Skip);
        assert_eq!(plan.repeated(), [name]);
    }

    #[test]
    fn missing_usage_only_marks_totals_partial_when_some_usage_was_reported() {
        let mut plan = VcsActionPlan::new(0., 0., false, 6, 3);
        plan.finish_round(false);
        assert!(!plan.partial);
        plan.usage(3.);
        plan.usage(2.);
        plan.finish_round(false);
        assert_eq!((plan.partial, plan.prior), (true, 5.));
    }
}
