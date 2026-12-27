use core::cell::Cell;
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
        limits,
    )?;
    params[..3].copy_from_slice(&totals);
    Some(selected)
}
