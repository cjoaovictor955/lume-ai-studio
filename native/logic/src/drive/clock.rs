use super::*;

/// Separate time policy from DOM events and timer handles. No JS callbacks
/// inside a mutable borrow, since a refresh can immediately queue another save.
#[wasm_bindgen]
#[derive(Default)]
pub struct DriveClock {
    last: Option<f64>,
    urgent: bool,
    pending: bool,
}
#[wasm_bindgen]
impl DriveClock {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }
    pub fn schedule(&mut self, delay: f64, hidden: bool, now: f64) -> String {
        if self.urgent {
            return "skip".into();
        }
        if hidden {
            return self.flush(now);
        }
        self.urgent = delay == 0.;
        self.pending = true;
        "timer".into()
    }
    pub fn flush(&mut self, now: f64) -> String {
        self.last = Some(now);
        self.pending = false;
        self.urgent = false;
        "sync".into()
    }
    pub fn hide(&mut self) -> String {
        self.last = None;
        self.urgent = false;
        if std::mem::take(&mut self.pending) {
            "sync"
        } else {
            "skip"
        }
        .into()
    }
    pub fn probe(&mut self, hidden: bool, now: f64) -> bool {
        if hidden
            || self.pending
            || self
                .last
                .is_some_and(|t| (0.0..1000.0).contains(&(now - t)))
        {
            return false;
        }
        self.last = Some(now);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn completion_has_priority_and_hiding_flushes_once() {
        let mut c = DriveClock::new();
        assert_eq!(c.schedule(0., false, 30.), "timer");
        assert_eq!(c.schedule(650., false, 31.), "skip");
        assert!(!c.probe(false, 40.));
        assert_eq!(c.hide(), "sync");
        assert_eq!(c.hide(), "skip");
        assert!(c.probe(false, 41.));
        assert!(!c.probe(false, 1040.));
        assert!(c.probe(false, 1041.));
        assert!(c.probe(false, 500.));
    }
}
