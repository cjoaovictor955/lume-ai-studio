//! Visible reply throughput. One counter per active second, including pauses in the median.
//! Bins never retain the text, a JavaScript object, or a per-event timestamp.
use crate::{estimate_tokens, CHARS_PER_TOKEN};
use wasm_bindgen::prelude::*;

const LAST_DENSE_BIN: usize = 3600;

// Same quarter weights as native/src/text.rs. Every boundary is a multiple
// of 16, so a 4 KiB lookup covers all UTF-16 units, including split pairs.
// Only weights are needed for live counters, never the JSON byte budget.
#[wasm_bindgen]
pub fn delivery_weights() -> Vec<u8> {
    (0..4096)
        .map(|block| match block << 4 {
            0..=0x2ff | 0x2000..=0x206f => 4,
            0x300..=0x7ff => 7,
            _ => 14,
        })
        .collect()
}

#[wasm_bindgen]
#[derive(Default)]
pub struct DeliveryMeter {
    first: Option<f64>,
    last: f64,
    first_batch: f64,
    chars: f64,
    bins: Vec<f64>,
}

#[wasm_bindgen]
impl DeliveryMeter {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    #[wasm_bindgen(getter)]
    pub fn first_ms(&self) -> Option<f64> {
        self.first
    }

    pub fn tokens(&self) -> f64 {
        estimate_tokens(self.chars)
    }

    pub fn add(&mut self, weight: f64, ms: f64) -> f64 {
        if !ms.is_finite() || ms < self.last || !weight.is_finite() || weight <= 0. {
            return self.tokens();
        }
        let first = *self.first.get_or_insert(ms);
        let second = ((ms - first) / 1000.).floor();
        // Beyond the first hour append only active seconds. A long pause
        // must neither allocate a huge vector nor merge separate bursts.
        let index = if self.bins.len() <= LAST_DENSE_BIN {
            (second as usize).min(LAST_DENSE_BIN)
        } else {
            let previous = ((self.last - first) / 1000.).floor();
            self.bins.len() - 1 + usize::from(second > previous)
        };
        if index >= self.bins.len() {
            self.bins.resize(index + 1, 0.);
        }
        self.bins[index] += weight;
        self.last = ms;
        self.chars += weight;
        // Several chunks may arrive together before the measured interval.
        if first == ms {
            self.first_batch = self.chars;
        }
        self.tokens()
    }

    pub fn average(&self, now: f64) -> Option<f64> {
        let duration = now - self.first?;
        if !now.is_finite() || now < self.last || duration < 250. || self.chars <= self.first_batch
        {
            return None;
        }
        Some((self.chars - self.first_batch) / CHARS_PER_TOKEN * 1000. / duration)
    }

    /// Return [duration, average, median, peak]. Sampling is repeatable, so a
    /// late usage event can calibrate the result without replaying any text.
    pub fn sample(&self, measured: Option<f64>) -> Option<Vec<f64>> {
        let duration = self.last - self.first?;
        let factor = measured.map_or(1., |tokens| tokens / (self.chars / CHARS_PER_TOKEN));
        let average = self.average(self.last)? * factor;
        if duration < 1000. {
            return Some(vec![duration, average, average, average]);
        }
        // Skipped seconds would sort before all stored values. Account for
        // them in the median position without materializing the zeroes.
        // Divide each middle value separately to match the original rounding.
        let mut values = self.bins.clone();
        let seconds = ((duration / 1000.) as usize).saturating_add(1);
        let skipped = seconds - values.len();
        let mid = seconds / 2;
        let even = seconds.is_multiple_of(2);
        let (lower, pivot, upper) =
            values.select_nth_unstable_by(mid.saturating_sub(skipped), f64::total_cmp);
        let hi = if mid < skipped {
            0.
        } else {
            *pivot / CHARS_PER_TOKEN
        };
        let lo = if even {
            lower.iter().copied().fold(0., f64::max) / CHARS_PER_TOKEN
        } else {
            hi
        };
        let peak = upper.iter().copied().fold(*pivot, f64::max) / CHARS_PER_TOKEN;
        Some(vec![
            duration,
            average,
            (lo + hi) / 2. * factor,
            peak * factor,
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elapsed_time_and_provider_calibration_exclude_the_first_delivery() {
        let mut meter = DeliveryMeter::new();
        meter.add(17.5, 950.);
        meter.add(17.5, 950.);
        meter.add(35., 1200.);
        assert_eq!(meter.average(1199.), None);
        assert_eq!(meter.average(1200.), Some(40.));
        assert_eq!(meter.sample(Some(40.)), Some(vec![250., 80., 80., 80.]));
        assert_eq!(meter.sample(None), Some(vec![250., 40., 40., 40.]));
    }

    #[test]
    fn order_statistics_include_pauses_and_preserve_the_chronological_bins() {
        let mut meter = DeliveryMeter::new();
        meter.add(35., 0.);
        meter.add(70., 1000.);
        meter.add(105., 3000.);
        assert_eq!(meter.sample(None).unwrap()[2..], [15., 30.]);
        meter.add(35., 3000.);
        assert_eq!(meter.sample(None).unwrap()[2..], [15., 40.]);
        meter.add(70., 4000.);
        assert_eq!(meter.sample(None).unwrap()[2..], [20., 40.]);
    }

    #[test]
    fn reversed_time_is_ignored_and_sparse_streams_are_bounded() {
        let mut meter = DeliveryMeter::new();
        for time in [f64::NAN, f64::INFINITY, -1.] {
            meter.add(35., time);
        }
        assert_eq!(meter.first_ms(), None);
        meter.add(35., 100.);
        meter.add(350., 99.);
        meter.add(70., 8_000_000.);
        assert_eq!(meter.tokens(), 30.);
        assert_eq!(meter.bins.len(), LAST_DENSE_BIN + 1);
        assert_eq!(meter.sample(None).unwrap()[2..], [0., 20.]);
    }
}
