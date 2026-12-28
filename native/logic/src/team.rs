//! A run is a bounded DAG. Workers can share only committed output from an
//! earlier wave. A separate request counter includes all VCS tool followups.
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct TeamPlan {
    size: u32,
    mode: u32,
    total: u32,
    cap: u32,
    sent: u32,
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
}

// A custom window can only narrow the model's limits. Use an independent
// guard at dispatch as tool schemas and tool results are added after planning.
#[wasm_bindgen]
pub fn team_room(context: u32, window: u32, output: u32, limit: u32) -> u32 {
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
