//! Physical pane sizes for both the WebView and browser. Measurements are
//! supplied together after a resize. Pointer motion only passes numbers.
use super::*;

#[derive(Debug, PartialEq)]
struct Limits {
    min: f64,
    max: f64,
    vertical: bool,
    direction: i32,
}
fn range(min: f64, max: f64, vertical: bool, direction: i32) -> Limits {
    let max = max.floor().max(1.);
    Limits {
        min: min.min(max),
        max,
        vertical,
        direction,
    }
}
fn limits(
    part: &str,
    width: f64,
    height: f64,
    stage_width: f64,
    stage_height: f64,
    rail: f64,
    flags: u8,
) -> Option<Limits> {
    let stacked = flags & 1 != 0;
    let split = flags & 2 != 0;
    let drawer = flags & 4 != 0;
    Some(match part {
        "rail" if drawer => range(208., 380f64.min(width - 42.), true, 1),
        "rail" => range(
            164.,
            420f64.min(width - if split && !stacked { 680. } else { 354. }),
            true,
            1,
        ),
        // A centered conversation gains one pixel at each edge.
        "chat" => range(248., stage_width - 24., true, 2),
        "editor" => range(
            38.,
            (stage_height * 0.62).min(stage_height - 112.).max(38.),
            false,
            -1,
        ),
        "comparison" if stacked => {
            range(96., (height * 0.63).min(height - 218.).max(60.), false, 1)
        }
        "comparison" => range(272., width - rail - 402., true, -1),
        _ => return None,
    })
}

#[wasm_bindgen]
pub fn pane_bounds(
    part: &str,
    width: f64,
    height: f64,
    stage_width: f64,
    stage_height: f64,
    rail: f64,
    flags: u8,
) -> Result<JsValue, JsValue> {
    let r = limits(part, width, height, stage_width, stage_height, rail, flags)
        .ok_or_else(|| err("Painel inválido."))?;
    Ok(obj(&[
        ("min", r.min.into()),
        ("max", r.max.into()),
        ("vertical", r.vertical.into()),
        ("direction", r.direction.into()),
    ]))
}

#[wasm_bindgen]
pub fn pane_size(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max).round()
}

#[wasm_bindgen]
pub fn pane_key(
    key: &str,
    value: f64,
    min: f64,
    max: f64,
    vertical: bool,
    direction: i32,
    step: f64,
) -> Option<f64> {
    let step = step * f64::from(direction.signum());
    let value = match (key, vertical) {
        ("Home", _) => min,
        ("End", _) => max,
        ("ArrowLeft", true) | ("ArrowUp", false) => value - step,
        ("ArrowRight", true) | ("ArrowDown", false) => value + step,
        _ => return None,
    };
    Some(pane_size(value, min, max))
}

// Preserve the original 58% approach at 60 Hz. Progress depends on elapsed
// time, including at 120/144 Hz and after a delayed animation frame.
#[wasm_bindgen]
pub fn pane_frame(current: f64, target: f64, elapsed_ms: f64) -> f64 {
    let remaining = 0.42f64.powf(elapsed_ms.clamp(0., 150.) * 0.060);
    let next = target + (current - target) * remaining;
    if (target - next).abs() < 0.75 {
        target
    } else {
        next
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn motion_matches_across_refresh_rates() {
        let after =
            |hz: f64, n: usize| (0..n).fold(200., |shown, _| pane_frame(shown, 500., 1000. / hz));
        assert!((after(60., 3) - after(120., 6)).abs() < 1e-8);
        assert!((after(60., 5) - after(144., 12)).abs() < 1e-8);
        assert_eq!(pane_frame(400., 180., 900.), 180.);
    }
    #[test]
    fn extreme_viewports_produce_usable_limits() {
        for part in ["chat", "rail", "editor", "comparison"] {
            for flags in 0..8 {
                for width in [0., 180., 390., 1024., 3100.] {
                    let r = limits(part, width, 640., width - 80., 130., 260., flags).unwrap();
                    assert!(r.min >= 1. && r.max >= r.min && r.direction != 0);
                }
            }
        }
    }
}
