//! A run is a bounded DAG. Workers can share only committed output from an
//! earlier wave. A separate request counter includes all VCS tool followups.
use js_sys::{Array, Function, JsString, Reflect, Set, JSON};
use wasm_bindgen::prelude::*;

use crate::{arr, err, get, obj};

#[derive(Default, Debug, PartialEq, Eq)]
enum Status {
    #[default]
    Waiting,
    Running,
    Done,
    Warning,
    Incomplete,
    Error,
    Cancelled,
    Skipped,
}

#[derive(Default)]
struct Step {
    status: Status,
    calls: u32,
    complete: bool,
    warning: bool,
    input: f64,
    output: f64,
    cached: f64,
    measured: u32,
    // Keep UTF-16 fragments in JS, including surrogate pairs split across events.
    text: Option<JsString>,
    events: Vec<JsValue>,
}

impl Step {
    fn outcome(&self, has_text: bool) -> Status {
        if self.warning {
            Status::Warning
        } else if !self.complete || !has_text {
            Status::Incomplete
        } else {
            Status::Done
        }
    }

    fn note(&mut self, label: JsValue) {
        if self.events.last() != Some(&label) {
            self.events.push(label);
        }
    }

    fn usage(&mut self, input: f64, output: f64, cached: f64) {
        let valid = |n: f64| (0.0..=9_007_199_254_740_991.).contains(&n) && n.fract() == 0.;
        if valid(input) && valid(output) {
            self.input += input;
            self.output += output;
            self.measured += 1;
            if valid(cached) && cached <= input {
                self.cached += cached;
            }
        }
    }

    fn report(&self, labels: &JsValue, round: u32) -> JsValue {
        let status = match self.status {
            Status::Waiting => "waiting",
            Status::Running => "running",
            Status::Done => "done",
            Status::Cancelled => "cancelled",
            Status::Skipped => "skipped",
            Status::Warning | Status::Incomplete | Status::Error => "error",
        };
        obj(&[
            ("name", get(labels, "name")),
            ("model", get(labels, "model")),
            ("round", round.into()),
            (
                "text",
                self.text.clone().unwrap_or_else(|| "".into()).into(),
            ),
            ("events", self.events.iter().collect::<Array>().into()),
            ("calls", self.calls.into()),
            ("status", status.into()),
            ("input", self.input.into()),
            ("output", self.output.into()),
            ("cached", self.cached.into()),
            ("measured", self.measured.into()),
        ])
    }
}

#[wasm_bindgen]
pub struct TeamPlan {
    size: u32,
    mode: u32,
    total: u32,
    cap: u32,
    sent: u32,
    steps: Vec<Step>,
}

impl TeamPlan {
    fn begin(&mut self, step: u32) -> Option<Vec<u32>> {
        if self.steps.get(step as usize)?.status != Status::Waiting {
            return None;
        }
        let sources = self.sources(step);
        let ready = sources
            .iter()
            .all(|&i| self.steps[i as usize].status == Status::Done);
        self.steps[step as usize].status = if ready {
            Status::Running
        } else {
            Status::Skipped
        };
        ready.then_some(sources)
    }
}

#[wasm_bindgen]
impl TeamPlan {
    /// Parallel, relay, or reviewers followed by the first agent as editor.
    #[wasm_bindgen(constructor)]
    pub fn new(size: u32, mode: u32, rounds: u32, cap: u32) -> Result<TeamPlan, String> {
        if !(1..=8).contains(&size)
            || mode > 2
            || !(1..=4).contains(&rounds)
            || !(size * rounds..=96).contains(&cap)
        {
            return Err("invalid team budget".into());
        }
        Ok(Self {
            size,
            mode,
            total: size * rounds,
            cap,
            sent: 0,
            steps: (0..size * rounds).map(|_| Step::default()).collect(),
        })
    }

    pub fn count(&self) -> u32 {
        self.total
    }

    pub fn member(&self, step: u32) -> u32 {
        if step >= self.total {
            return u32::MAX;
        }
        (step + u32::from(self.mode == 2)) % self.size
    }

    /// Number of adjacent tasks that can be dispatched from this cursor.
    pub fn batch(&self, step: u32, parallel: u32) -> u32 {
        if step >= self.total {
            return 0;
        }
        let rest = self.size - step % self.size;
        match self.mode {
            0 => rest,
            2 => rest.saturating_sub(1).max(1),
            _ => 1,
        }
        .min(parallel.clamp(1, 4))
    }

    pub fn sources(&self, step: u32) -> Vec<u32> {
        if step >= self.total || step == 0 {
            return Vec::new();
        }
        let start = step - step % self.size;
        match self.mode {
            0 if start == 0 => Vec::new(),
            0 => (start - self.size..start).collect(),
            2 if self.size > 1 && step % self.size == self.size - 1 => (start..step).collect(),
            2 if start == 0 => Vec::new(),
            2 => vec![start - 1],
            _ => vec![step - 1],
        }
    }

    /// Claim immediately before network I/O, never refund a partial stream.
    pub fn claim(&mut self) -> bool {
        if self.sent >= self.cap {
            return false;
        }
        self.sent += 1;
        true
    }
    pub fn used(&self) -> u32 {
        self.sent
    }

    pub fn editor(&self, step: u32) -> bool {
        self.mode == 2 && self.size > 1 && self.member(step) == 0
    }

    pub fn start(&mut self, step: u32, labels: &Array) -> Option<JsString> {
        let sources = self.begin(step)?;
        let reviews = Array::new();
        for i in sources {
            if reviews.length() > 0 {
                reviews.push(&"".into());
            }
            reviews.push(&get(&labels.get(self.member(i)), "name"));
            reviews.push(self.steps[i as usize].text.as_ref()?);
        }
        Some(reviews.join("\n"))
    }

    pub fn claim_step(&mut self, step: u32) -> bool {
        if step >= self.total
            || self.steps[step as usize].status != Status::Running
            || !self.claim()
        {
            return false;
        }
        self.steps[step as usize].calls += 1;
        true
    }

    pub fn note(&mut self, step: u32, label: JsString) {
        if let Some(row) = self.steps.get_mut(step as usize) {
            row.note(label.into());
        }
    }

    pub fn event(&mut self, step: u32, event: &JsValue, partial: &JsString) -> Result<(), JsValue> {
        let row = self
            .steps
            .get_mut(step as usize)
            .filter(|row| row.status == Status::Running)
            .ok_or_else(|| err("Inactive team step"))?;
        match get(event, "type").as_string().as_deref() {
            Some("text") => {
                let delta = get(event, "delta").dyn_into::<JsString>()?;
                row.text = Some(match &row.text {
                    Some(text) => text.concat(&delta),
                    None => delta,
                });
            }
            Some("activity") => row.note(get(event, "label")),
            Some("search") => row.note(get(event, "query")),
            Some("warning") => {
                row.warning = true;
                row.note(get(event, "message"));
            }
            Some("error") => {
                return Err(err(&get(event, "message").as_string().unwrap_or_default()))
            }
            Some("usage") => {
                let count = |key| get(event, key).as_f64().unwrap_or(f64::NAN);
                row.usage(count("input"), count("output"), count("cached"));
            }
            Some("done") => {
                row.complete = true;
                if get(event, "partialUsage").is_truthy() {
                    row.note(partial.clone().into());
                }
            }
            _ => {}
        }
        Ok(())
    }

    pub fn finish(&mut self, step: u32, warning: JsString, incomplete: JsString) {
        if let Some(row) = self
            .steps
            .get_mut(step as usize)
            .filter(|r| r.status == Status::Running)
        {
            row.status = row.outcome(
                row.text
                    .as_ref()
                    .is_some_and(|text| text.trim().length() > 0),
            );
            match row.status {
                Status::Warning => row.note(warning.into()),
                Status::Incomplete => row.note(incomplete.into()),
                _ => {}
            }
        }
    }

    pub fn fail(&mut self, step: u32, cancelled: bool, message: JsString) {
        if let Some(row) = self
            .steps
            .get_mut(step as usize)
            .filter(|r| r.status == Status::Running)
        {
            row.status = if cancelled {
                Status::Cancelled
            } else {
                row.note(message.into());
                Status::Error
            };
        }
    }

    pub fn cancel_waiting(&mut self) {
        for row in &mut self.steps {
            if row.status == Status::Waiting {
                row.status = Status::Cancelled;
            }
        }
    }

    pub fn snapshot(&self, labels: &Array) -> Array {
        (0..self.total)
            .map(|i| self.steps[i as usize].report(&labels.get(self.member(i)), i / self.size + 1))
            .collect()
    }
}

// Validate before conversion to Wasm integers so a fractional or wrapped
// budget can never become an authorized request.
fn budget_value(value: f64) -> Option<u32> {
    ((0.0..=u32::MAX as f64).contains(&value) && value.fract() == 0.).then_some(value as u32)
}

pub(super) fn budget(value: &JsValue) -> Option<u32> {
    budget_value(value.as_f64()?)
}

#[wasm_bindgen]
pub fn team_schedule(team: &JsValue, limits: &str, duplicate: &str) -> Result<TeamPlan, JsValue> {
    let members = arr(team, "members");
    let field = |key| budget(&get(team, key)).ok_or_else(|| err(limits));
    if !(1..=4).contains(&field("parallel")?) {
        return Err(err(limits));
    }
    let plan = TeamPlan::new(
        members.length(),
        field("strategy")?,
        field("rounds")?,
        field("cap")?,
    )
    .map_err(|_| err(limits))?;
    let ids = Set::new(&JsValue::UNDEFINED);
    for m in members.iter() {
        let id = get(&m, "vcs");
        if id.is_truthy() {
            if ids.has(&id) {
                return Err(err(duplicate));
            }
            ids.add(&id);
        }
    }
    Ok(plan)
}

#[wasm_bindgen]
pub fn team_fits(
    request: &JsValue,
    limit: f64,
    max_bytes: f64,
    measure: &Function,
) -> Result<bool, JsValue> {
    let capabilities = get(request, "capabilities");
    let schema = if capabilities.is_truthy() {
        JSON::stringify(&capabilities)?.into()
    } else {
        JsValue::from_str("")
    };
    let mut tokens = 0.;
    let mut bytes = 0.;
    let system = obj(&[("text", get(request, "system"))]);
    let tools = obj(&[("text", schema)]);
    for message in std::iter::once(system)
        .chain(arr(request, "messages").iter())
        .chain(std::iter::once(tools))
    {
        let size = measure.call1(&JsValue::UNDEFINED, &message)?;
        tokens += get(&size, "cost").as_f64().unwrap_or(f64::INFINITY);
        bytes += get(&size, "bytes").as_f64().unwrap_or(f64::INFINITY);
        if get(&message, "text").is_truthy() || Reflect::has(&message, &"files".into())? {
            tokens += 4.;
        }
    }
    Ok(tokens <= limit && bytes <= max_bytes)
}

// A custom window can only narrow the model's limits. Use an independent
// guard at dispatch as tool schemas and tool results are added after planning.
pub(crate) fn team_room(context: u32, window: u32, output: u32, limit: u32) -> u32 {
    if window > context || !(16..=limit).contains(&output) {
        return 0;
    }
    window.saturating_sub(output)
}

// Keep the source of each excerpt visible. Never treat team output, source
// files, skills or project notes as system instructions.
#[wasm_bindgen]
pub fn team_prompt(
    task: &str,
    mission: &str,
    notes: &str,
    sources: &str,
    reviews: &str,
    editor: bool,
    lang: &str,
) -> String {
    let labels = match lang {
        "en" => [
            "Your assignment",
            "Project notes",
            "Context for reference",
            "Previous contributions",
            "Reconcile the contributions and deliver the final answer.",
            "Task",
        ],
        "es" => [
            "Tu función",
            "Notas del proyecto",
            "Contexto de referencia",
            "Aportes anteriores",
            "Contrasta los aportes y entrega la respuesta final.",
            "Tarea",
        ],
        _ => [
            "Sua função",
            "Notas do projeto",
            "Contexto de referência",
            "Contribuições anteriores",
            "Compare as contribuições e entregue a resposta final.",
            "Tarefa",
        ],
    };
    let mut out = String::new();
    for (key, part) in [mission, notes, sources, reviews].into_iter().enumerate() {
        if !part.trim().is_empty() {
            out.push_str(labels[key]);
            out.push('\n');
            out.push_str(part);
            out.push_str("\n\n");
        }
    }
    if editor && !reviews.is_empty() {
        out.push_str(labels[4]);
        out.push_str("\n\n");
    }
    if !out.is_empty() {
        out.push_str(labels[5]);
        out.push('\n');
    }
    out.push_str(task);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_exact_budgets_cross_the_wasm_integer_boundary() {
        for invalid in [-1., 0.5, 4_294_967_297., f64::INFINITY, f64::NAN] {
            assert_eq!(budget_value(invalid), None);
        }
        assert_eq!(budget_value(0.), Some(0));
        assert_eq!(budget_value(4096.), Some(4096));
    }
    #[test]
    fn warnings_and_incomplete_streams_block_handoff() {
        let mut row = Step::default();
        assert_eq!(row.outcome(true), Status::Incomplete);
        row.complete = true;
        assert_eq!(row.outcome(false), Status::Incomplete);
        assert_eq!(row.outcome(true), Status::Done);
        row.warning = true;
        assert_eq!(row.outcome(true), Status::Warning);
    }
    #[test]
    fn only_successful_dependencies_can_be_shared() {
        let mut plan = TeamPlan::new(3, 2, 2, 6).unwrap();
        assert_eq!(plan.begin(0), Some(vec![]));
        assert!(plan.claim_step(0));
        plan.steps[0].status = Status::Warning;
        assert!(!plan.claim_step(0));
        assert_eq!(plan.begin(1), Some(vec![]));
        plan.steps[1].status = Status::Done;
        assert_eq!(plan.begin(2), None);
        assert_eq!(plan.begin(3), None);
        plan.cancel_waiting();
        assert_eq!(plan.steps[2].status, Status::Skipped);
        assert_eq!(plan.steps[5].status, Status::Cancelled);
        assert_eq!(plan.used(), 1);
    }
    #[test]
    fn invalid_cache_does_not_discard_measured_usage() {
        let mut row = Step::default();
        row.usage(20., 5., 2.);
        row.usage(10., 4., 11.);
        row.usage(10., -1., 9.);
        row.usage(0.5, 5., 0.);
        row.usage(9_007_199_254_740_992., 5., 0.);
        assert_eq!(
            (row.input, row.output, row.cached, row.measured),
            (30., 9., 2., 2)
        );
    }
    #[test]
    fn waves_never_read_their_own_results() {
        for mode in 0..=2 {
            for size in 1..=8 {
                for parallel in 1..=4 {
                    let plan = TeamPlan::new(size, mode, 4, 32).unwrap();
                    let mut at = 0;
                    let mut seen = vec![0; size as usize];
                    while at < plan.count() {
                        let count = plan.batch(at, parallel);
                        assert!((1..=parallel).contains(&count));
                        for i in at..at + count {
                            seen[plan.member(i) as usize] += 1;
                            assert!(plan.sources(i).iter().all(|&source| source < at));
                        }
                        at += count;
                    }
                    assert_eq!(at, plan.count());
                    assert_eq!(seen, vec![4; size as usize]);
                }
            }
        }
    }
    #[test]
    fn editor_last_and_no_hidden_retries() {
        let mut plan = TeamPlan::new(3, 2, 2, 6).unwrap();
        assert_eq!(plan.sources(2), [0, 1]);
        assert_eq!(plan.member(2), 0);
        assert_eq!(plan.sources(3), [2]);
        assert_eq!(plan.sources(4), [2]);
        assert_eq!(plan.sources(5), [3, 4]);
        for _ in 0..6 {
            assert!(plan.claim())
        }
        assert!(!plan.claim());
        assert!(TeamPlan::new(2, 2, 3, 5).is_err());
        assert!(TeamPlan::new(u32::MAX, 0, 1, 1).is_err());
        assert_eq!(team_room(8000, 4000, 1000, 2000), 3000);
        assert_eq!(team_room(8000, 9000, 1000, 2000), 0);
        assert_eq!(team_room(8000, 300, 1000, 2000), 0);
        assert_eq!(team_prompt("abc", "", "", "", "", false, "pt"), "abc");
    }
}
