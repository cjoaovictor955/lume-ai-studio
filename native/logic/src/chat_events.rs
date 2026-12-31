//! Classify one usage column in a scalar call. Counts are nonnegative safe
//! integers, so NaN can represent a missing measurement at the boundary.
use wasm_bindgen::prelude::*;

fn mark(amount: f64, incomplete: bool) -> u8 {
    if !incomplete || amount.is_nan() {
        0
    } else if amount == 0. {
        2
    } else {
        1
    }
}

// Two bits per cell, from least to most significant. 0 = no partial
// marker, 1 = append an asterisk, 2 = replace an unconfirmed zero by —*.
#[wasm_bindgen]
pub fn chat_usage_marks(
    input: f64,
    output: f64,
    cached: f64,
    reasoning: f64,
    partial: bool,
    partial_cache: bool,
    partial_reasoning: bool,
) -> u8 {
    mark(input, partial)
        | (mark(output, partial) << 2)
        | (mark(cached, partial || partial_cache) << 4)
        | (mark(reasoning, partial || partial_reasoning) << 6)
}

#[cfg(test)]
mod tests {
    use super::{chat_usage_marks, mark};

    #[test]
    fn missing_counts_do_not_mark_a_report_as_partial() {
        assert_eq!(mark(f64::NAN, true), 0);
    }

    #[test]
    fn only_a_confirmed_zero_is_a_displayable_count() {
        assert_eq!(mark(0., false), 0);
        assert_eq!(mark(0., true), 2);
        assert_eq!(mark(12., true), 1);
    }

    #[test]
    fn flags_for_subsets_do_not_mark_input_and_output() {
        assert_eq!(
            chat_usage_marks(4., 2., 0., 1., false, true, true),
            0b01_10_00_00
        );
        assert_eq!(
            chat_usage_marks(4., 0., 2., f64::NAN, true, false, false),
            0b00_01_10_01
        );
    }
}
