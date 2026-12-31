use core::{
    cell::Cell,
    sync::atomic::{AtomicU8, Ordering::Relaxed},
};

pub trait Flag {
    fn get(&self) -> u8;
    fn set(&self, value: u8);
}

impl Flag for AtomicU8 {
    fn get(&self) -> u8 {
        self.load(Relaxed)
    }
    fn set(&self, value: u8) {
        self.store(value, Relaxed)
    }
}
impl Flag for Cell<u8> {
    fn get(&self) -> u8 {
        self.get()
    }
    fn set(&self, value: u8) {
        self.set(value)
    }
}

pub const STRIDE: usize = 3;

struct Window<'a, F, S> {
    cost: F,
    selected: &'a [S],
    tokens: f64,
    bytes: f64,
    available: f64,
    byte_limit: f64,
    reserve: f64,
    remaining: usize,
    over_budget: bool,
}

impl<F: Fn(usize) -> f64, S: Flag> Window<'_, F, S> {
    fn take(&mut self, index: usize, pinned: bool) -> bool {
        if self.selected[index].get() != 0 {
            return true;
        }
        let tokens = self.tokens + (self.cost)(index * STRIDE);
        let bytes = self.bytes + (self.cost)(index * STRIDE + 1);
        // A provider measurement can be higher than the local estimate. In that
        // case adding the very last omitted turn would restore the rejected input.
        if !pinned
            && (tokens > self.available - self.reserve
                || bytes > self.byte_limit
                || (self.remaining == 1 && self.over_budget))
        {
            return false;
        }
        self.tokens = tokens;
        self.bytes = bytes;
        self.remaining -= 1;
        self.selected[index].set(1);
        true
    }
}

pub fn select(
    cost: impl Fn(usize) -> f64,
    selected: &[impl Flag],
    order: Option<impl Iterator<Item = usize>>,
    pins: Option<&[u32]>,
    [tokens, bytes, budget, available, byte_limit, full]: [f64; 6],
) -> Option<[f64; 3]> {
    let count = selected.len();
    let mut window = Window {
        cost,
        selected,
        tokens,
        bytes,
        available,
        byte_limit,
        reserve: 0.0,
        remaining: count,
        over_budget: full > budget,
    };
    if let Some(indices) = pins {
        // The paged caller starts with a fresh, zero-filled mask. Reuse
        // the ascending pin indices already found during the JS pass.
        for &index in indices {
            let i = index as usize;
            if i >= count {
                return None;
            }
            window.take(i, true);
        }
    } else {
        for (i, chosen) in selected.iter().enumerate() {
            chosen.set(0);
            let pin = (window.cost)(i * STRIDE + 2);
            if pin != 0.0 && !pin.is_nan() {
                window.take(i, true);
            }
        }
    }
    if let Some(order) = order.filter(|_| count > 0) {
        let last = count - 1;
        window.take(last, false);
        window.take(0, false);
        // The context budget is nonnegative. Reserve at most ten percent,
        // after the first and last exchanges have had a chance to fit.
        let cap = (budget * 0.1) as u32;
        window.reserve = (window.available - window.tokens)
            .min(cap.min(2100) as f64)
            .max(0.0);
        for i in (last.saturating_sub(5)..last).rev() {
            window.take(i, false);
        }
        for index in order {
            if index >= count {
                return None;
            }
            window.take(index, false);
        }
    } else {
        // Sliding windows must stop at the first gap, even if older turns fit.
        for i in (0..count).rev() {
            if !window.take(i, false) {
                break;
            }
        }
    }
    if window.remaining == 0 {
        window.tokens = full;
    }
    Some([window.tokens, window.bytes, window.reserve])
}
