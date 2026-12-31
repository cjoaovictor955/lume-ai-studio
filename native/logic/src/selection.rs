use core::cell::{Cell, RefCell};
use js_sys::{Float64Array, RangeError, Uint32Array};
use wasm_bindgen::prelude::*;

#[path = "../../src/window.rs"]
mod window;

#[wasm_bindgen]
pub fn large_window(costs: &[f64], order: &[u32], params: &mut [f64]) -> Option<Vec<u8>> {
    let count = costs.len() / window::STRIDE;
    if !costs.len().is_multiple_of(window::STRIDE) || (!order.is_empty() && order.len() != count) {
        return None;
    }
    let limits = (&*params).try_into().ok()?;
    let mut selected = vec![0; count];
    let totals = window::select(
        |i| costs[i],
        Cell::from_mut(selected.as_mut_slice()).as_slice_of_cells(),
        (!order.is_empty()).then(|| order.iter().map(|&i| i as usize)),
        None,
        limits,
    )?;
    params[..3].copy_from_slice(&totals);
    Some(selected)
}

const PAGE: usize = 4096;
const PAGE_VALUES: usize = PAGE * window::STRIDE;
const PAGE_BYTES: usize = PAGE_VALUES * size_of::<f64>() + PAGE * size_of::<u32>();

// The pin pass and the sliding pass both visit contiguous rows. A ranked
// lookup outside this page must not copy a full page per random access.
struct Metrics<'a> {
    source: &'a Float64Array,
    values: Vec<f64>,
    start: usize,
    rolling: bool,
}

impl Metrics<'_> {
    fn read(&mut self, index: usize) -> f64 {
        if index < self.start || index >= self.start + self.values.len() {
            if !self.rolling && index % window::STRIDE != 2 {
                return self.source.get_index(index as u32);
            }
            self.start = index / PAGE_VALUES * PAGE_VALUES;
            let end = (self.start + PAGE_VALUES).min(self.source.length() as usize);
            self.values.resize(end - self.start, 0.);
            self.source
                .subarray(self.start as u32, end as u32)
                .copy_to(&mut self.values);
        }
        self.values[index - self.start]
    }
}

/// Stream the large JS columns without letting the Wasm heap grow with the
/// entire metric table. The chronological mask alone needs one byte per turn.
#[wasm_bindgen]
pub fn paged_window(
    costs: &Float64Array,
    order: &Uint32Array,
    params: &mut [f64],
    pins: Option<Box<[u32]>>,
) -> Result<Option<Vec<u8>>, JsValue> {
    let length = costs.length() as usize;
    let count = length / window::STRIDE;
    let ranked = order.length() != 0;
    let invalid = || RangeError::new("Invalid context metrics");
    if !length.is_multiple_of(window::STRIDE) || (ranked && order.length() as usize != count) {
        return Err(invalid().into());
    }
    let limits: [f64; 6] = (&*params).try_into().map_err(|_| invalid())?;
    // Keep the JS fallback for non-finite inputs. Its Math.min propagates
    // NaN and its pin predicate treats NaN as false, unlike the fast kernel.
    let pin_bytes = pins.as_deref().map_or(0, size_of_val);
    if count + pin_bytes > 8 * 1024 * 1024 - PAGE_BYTES - size_of_val(params)
        || !limits.iter().all(|x| x.is_finite())
    {
        return Ok(None);
    }
    let metrics = RefCell::new(Metrics {
        source: costs,
        values: Vec::with_capacity(PAGE_VALUES),
        start: 0,
        rolling: !ranked,
    });
    let finite = Cell::new(true);
    let priority = ranked.then(|| {
        (0..count).step_by(PAGE).flat_map(|start| {
            order
                .subarray(start as u32, (start + PAGE).min(count) as u32)
                .to_vec()
                .into_iter()
                .map(|i| i as usize)
        })
    });
    let mut selected = vec![0; count];
    let totals = window::select(
        |index| {
            let value = metrics.borrow_mut().read(index);
            if !value.is_finite() {
                finite.set(false);
            }
            value
        },
        Cell::from_mut(selected.as_mut_slice()).as_slice_of_cells(),
        priority,
        pins.as_deref(),
        limits,
    )
    .ok_or_else(|| RangeError::new("Invalid context order"))?;
    if !finite.get() {
        return Ok(None);
    }
    params[..3].copy_from_slice(&totals);
    Ok(Some(selected))
}
