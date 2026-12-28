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

// Keep the fixed axis in the DOM. Only the movable dimension crosses the
// Wasm boundary, including when restoring preferences on a smaller display.
#[wasm_bindgen]
pub fn panel_width(start: f64, dx: f64, viewport: f64, dialog: bool) -> f64 {
    let (min, gutter) = if dialog { (300., 24.) } else { (294., 396.) };
    pane_size(start + dx, min, (viewport - gutter).floor().max(1.))
}

#[wasm_bindgen]
pub fn panel_height(start: f64, dy: f64, viewport: f64, dialog: bool) -> f64 {
    let (min, ratio) = if dialog { (180., 0.94) } else { (64., 0.72) };
    pane_size(start + dy, min, (viewport * ratio).floor().max(1.))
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

// Pages normally contain 12 turns. While appending, retain the start of the
// newest page so completion does not unmount the turn being read. Once a
// second full page accumulates, roll a whole page into the older history.
// Return [first, exclusive end, start of newest page] in absolute coordinates.
#[wasm_bindgen]
pub fn transcript_range(count: u32, page: u32, size: u32, anchor: Option<u32>) -> Vec<u32> {
    let size = size.max(1);
    let normal = count.saturating_sub(size);
    let start = anchor.unwrap_or(normal).min(normal);
    let overflow = (normal - start).saturating_sub(size);
    // overflow <= normal - size, so the rounded increment still fits.
    let latest = start + overflow.div_ceil(size) * size;
    if page == 0 {
        return vec![latest, count, latest];
    }
    let end = latest.saturating_sub((page - 1).saturating_mul(size));
    vec![end.saturating_sub(size), end, latest]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grips_fit_the_viewport_after_rotation_and_preserve_fixed_axes() {
        // The keyboard and a narrow screen can leave less room than the preferred minimum.
        assert_eq!(panel_width(900., 0., 280., true), 256.);
        assert_eq!(panel_width(100., 0., 1200., true), 300.);
        assert_eq!(panel_width(800., 0., 900., false), 504.);
        assert_eq!(panel_width(250., -800., 1100., false), 294.);
        assert_eq!(panel_height(500., 0., 180., true), 169.);
        assert_eq!(panel_height(900., 0., 650., false), 468.);
        assert_eq!(panel_height(200., -1000., 650., false), 64.);
        assert_eq!(panel_height(80., 1., 0., true), 1.);
        assert_eq!(panel_width(f64::NAN, 0., 760., true), 300.);
        assert_eq!(panel_height(260., 12., 580., true), 272.);
    }
    #[test]
    fn new_turns_extend_the_reading_window_without_omitting_history() {
        assert_eq!(transcript_range(1200, 0, 12, None), [1188, 1200, 1188]);
        assert_eq!(
            transcript_range(1201, 0, 12, Some(1188)),
            [1188, 1201, 1188]
        );
        assert_eq!(
            transcript_range(1213, 1, 12, Some(1188)),
            [1188, 1200, 1200]
        );
        for total in 0..100 {
            for anchor in [None, Some(0), Some(3), Some(60), Some(u32::MAX)] {
                let mut end = total;
                for page in 0..10 {
                    let range = transcript_range(total, page, 12, anchor);
                    assert_eq!(range[1], end);
                    assert!(end - range[0] <= if page == 0 { 24 } else { 12 });
                    end = range[0];
                }
                assert_eq!(end, 0);
            }
        }
        assert_eq!(transcript_range(25, u32::MAX, 12, None), [0, 0, 13]);
        assert_eq!(transcript_range(u32::MAX, 0, 0, Some(0))[1], u32::MAX);
    }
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
