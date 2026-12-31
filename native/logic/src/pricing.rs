//! USD per million tokens unless billed per call, minute or character.
//! Standard service snapshot from 2026-12-23. Sources in guides/recursos.md.
use super::*;
use js_sys::{Date, Map, Math};

#[derive(Clone, Copy, PartialEq)]
enum Tier {
    Flat,
    Long,
    Peak,
}

fn rates(input: f64, cached: f64, output: f64, web: f64) -> JsValue {
    obj(&[
        ("input", input.into()),
        ("cached", cached.into()),
        ("output", output.into()),
        ("web", web.into()),
    ])
}

// Materialize once per realm. The settings editor reads the same records as
// the cost accumulator, including the presence or absence of the peak flag.
#[wasm_bindgen]
pub fn pricing_standard() -> Map {
    use Tier::*;
    let standard = Map::new();
    for (id, input, cached, output, web, tier) in [
        ("gpt-6.2-astra", 8., 0.4, 40., 0.01, Long),
        ("gpt-6-astra", 10., 1., 50., 0.01, Long),
        ("gpt-6.1-sol", 2., 0.1, 10., 0.01, Long),
        ("gpt-6-sol", 2., 0.2, 10., 0.01, Long),
        ("gpt-5.5-pro", 30., 30., 180., 0.01, Long),
        ("gpt-5.4-pro", 30., 30., 180., 0.01, Long),
        ("text-embedding-3-small", 0.02, 0.02, 0., 0., Flat),
        ("text-embedding-3-large", 0.13, 0.13, 0., 0., Flat),
        ("text-embedding-ada-002", 0.1, 0.1, 0., 0., Flat),
        ("gpt-5.4-mini", 0.75, 0.075, 4.5, 0.01, Flat),
        ("gpt-5.4-nano", 0.2, 0.02, 1.25, 0.01, Flat),
        ("gpt-5.4", 2.5, 0.25, 15., 0.01, Long),
        ("gpt-5.5", 5., 0.5, 30., 0.01, Long),
        ("gpt-5.6-sol", 5., 0.5, 30., 0.01, Long),
        ("gpt-5.6-terra", 2., 0.2, 12., 0.01, Long),
        ("gpt-5.6-luna", 0.2, 0.02, 1.2, 0.01, Long),
        ("gpt-6.3-astra", 8., 0.4, 40., 0.01, Long),
        ("gpt-6.2-sol", 2., 0.1, 10., 0.01, Long),
        ("gpt-6.1-terra", 1., 0.05, 5., 0.01, Long),
        ("gpt-6-luna", 0.1, 0.01, 0.5, 0.01, Long),
        ("claude-sonnet-5-6", 2., 0.1, 10., 0.01, Flat),
        ("claude-opus-5-6", 4., 0.2, 20., 0.01, Flat),
        ("gemini-4-neon", 3., 0.15, 15., 0., Flat),
        ("gemini-helium", 1.5, 0.075, 7.5, 0., Flat),
        ("openai/gpt-oss-20b", 0.17, 0.085, 0.36, 0., Flat),
        ("openai/gpt-oss-120b", 0.33, 0.165, 0.71, 0., Flat),
        ("qwen/qwen3.8-27b", 0.8, 0.8, 4., 0., Flat),
        ("@deepseek:deepseek-flash", 0.15, 0.003, 0.6, 0., Peak),
        ("@deepseek:deepseek-v4-pro", 0.66, 0.022, 1.98, 0., Peak),
        ("@openrouter:openrouter/free", 0., 0., 0., 0., Flat),
    ] {
        let rate = rates(input, cached, output, web);
        put(&rate, "long", tier == Long);
        if tier == Peak {
            put(&rate, "peak", true)
        }
        standard.set(&id.into(), &rate);
    }
    standard
}

#[wasm_bindgen]
pub fn pricing_valid(value: &JsValue) -> bool {
    value.is_object()
        && ["input", "cached", "output", "web"].iter().all(|key| {
            get(value, key)
                .as_f64()
                .is_some_and(|n| (0.0..=1_000_000.0).contains(&n))
        })
}

fn fixed(custom: &Object, id: &JsValue) -> Result<Option<JsValue>, JsValue> {
    if !Object::has_own(custom, id) {
        return Ok(None);
    }
    let value = Reflect::get(custom, id)?;
    Ok(pricing_valid(&value).then(|| obj(&[("fixed", value)])))
}

#[wasm_bindgen]
pub fn pricing_tariff(
    id: &JsValue,
    custom: &Object,
    rate_id: &Function,
    standard: &Map,
) -> Result<JsValue, JsValue> {
    if let Some(exact) = fixed(custom, id)? {
        return Ok(exact);
    }
    // The resolver also knows models registered since the last catalog load.
    let base = rate_id.call1(&JsValue::UNDEFINED, id)?;
    if base != *id {
        if let Some(family) = fixed(custom, &base)? {
            return Ok(family);
        }
    }
    Ok(standard.get(&base))
}

fn peak(day: u32, hour: u32) -> bool {
    (1..=5).contains(&day) && matches!(hour, 1..=3 | 6..=9)
}

fn peak_millis(time: f64) -> bool {
    // Date clips to whole milliseconds. Unix day zero was a Thursday.
    if !(-8.64e15..=8.64e15).contains(&time) {
        return false;
    }
    let hours = (time as i64).div_euclid(3_600_000);
    let day = (hours.div_euclid(24) + 4).rem_euclid(7);
    peak(day as u32, hours.rem_euclid(24) as u32)
}

#[wasm_bindgen]
pub fn pricing_peak(time: &JsValue) -> bool {
    if let Some(ms) = time.as_f64() {
        return peak_millis(ms);
    }
    // Old imported histories can also provide a date string.
    if nullish(time) {
        return false;
    }
    let date = Date::new(time);
    peak(date.get_utc_day(), date.get_utc_hours())
}

const MAX_SAFE: f64 = 9_007_199_254_740_991.;
const VALID_CACHE: u8 = 1;
const VALID_CALLS: u8 = 2;
const VALID_REPORT: u8 = 4;

// Keep the original f64s in the caller. Returning just a mask avoids allocating
// a per-request result and distinguishes missing fields from valid zeroes.
#[wasm_bindgen]
pub fn pricing_request_fields(input: f64, cached: f64, calls: f64, reported: f64) -> u8 {
    let count = |n: f64| (0.0..=MAX_SAFE).contains(&n) && n.trunc() == n;
    let mut fields = 0;
    if count(cached) && cached <= input {
        fields |= VALID_CACHE;
    }
    if count(calls) {
        fields |= VALID_CALLS;
    }
    // Reported USD can be sub-cent fractions, unlike token or call counts.
    if (0.0..=MAX_SAFE).contains(&reported) {
        fields |= VALID_REPORT;
    }
    fields
}

fn number(v: JsValue) -> f64 {
    // Arithmetic on imported meter fields uses JS numeric coercion, whereas
    // saved tariffs above accept only actual numbers.
    v.unchecked_into_f64()
}

#[wasm_bindgen]
pub fn pricing_adjusted(rate: &JsValue, long: bool, peak: bool) -> JsValue {
    let factor = if long || peak { 2. } else { 1. };
    rates(
        number(get(rate, "input")) * factor,
        number(get(rate, "cached")) * factor,
        number(get(rate, "output")) * if long { 1.5 } else { factor },
        number(get(rate, "web")),
    )
}

fn image_two(model: &str) -> bool {
    matches!(
        model,
        "gpt-image-2"
            | "gpt-image-2.5-flare"
            | "gpt-image-2.6-flare"
            | "gpt-image-2.5-sunburst"
            | "gpt-image-2.6-sunburst"
    )
}

fn live(model: &str) -> bool {
    matches!(model, "gpt-live-1.1" | "gpt-live-1.2")
}

fn media_model(id: &str) -> &str {
    let id = id.strip_prefix("@paint:openai:").unwrap_or(id);
    const DATE: &[u8] = b"-0000-00-00";
    if let Some((base, suffix)) = id.split_at_checked(id.len().saturating_sub(DATE.len())) {
        if suffix.len() == DATE.len()
            && suffix.bytes().zip(DATE).all(|(c, pattern)| {
                if *pattern == b'-' {
                    c == b'-'
                } else {
                    c.is_ascii_digit()
                }
            })
        {
            return base;
        }
    }
    id.strip_suffix("-1106").unwrap_or(id)
}

// Input, cached and output prices for text, audio and image, respectively.
fn media_rates(model: &str) -> Option<[[f64; 3]; 3]> {
    let zero = [0.; 3];
    let mini = model.contains("mini");
    Some(match model {
        _ if image_two(model) => [[5., 1.25, 0.], zero, [8., 2., 30.]],
        "gpt-image-1" => [[5., 1.25, 0.], zero, [10., 2.5, 40.]],
        _ if model.starts_with("gpt-realtime") => {
            if mini {
                [[0.6, 0.06, 2.4], [10., 0.3, 20.], [0.8, 0.08, 0.]]
            } else {
                let output = if model.starts_with("gpt-realtime-2") {
                    24.
                } else {
                    16.
                };
                [[4., 0.4, output], [32., 0.4, 64.], [5., 0.5, 0.]]
            }
        }
        _ if model.starts_with("gpt-audio") => {
            if mini {
                [[0.6, 0.6, 2.4], [10., 10., 20.], zero]
            } else {
                [[2.5, 2.5, 10.], [32., 32., 64.], zero]
            }
        }
        "gpt-6.3-astra" => [[8., 0.4, 40.], [8., 0.4, 0.], zero],
        "gpt-4o-mini-tts" => [[0.6, 0.6, 0.], [0., 0., 12.], zero],
        "gpt-4o-mini-transcribe" => [[1.25, 1.25, 5.], [3., 3., 0.], zero],
        "gpt-4o-transcribe" => [[2.5, 2.5, 10.], [6., 6., 0.], zero],
        _ => return None,
    })
}

// Read meter fields directly. Reflective lookups would marshal the same
// strings repeatedly for every voice segment in a session.
#[wasm_bindgen]
extern "C" {
    type Meter;
    #[wasm_bindgen(method, getter)]
    fn characters(this: &Meter) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn seconds(this: &Meter) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn paused(this: &Meter) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn audio(this: &Meter) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn image(this: &Meter) -> JsValue;
    #[wasm_bindgen(method,getter=cachedAudio)]
    fn cached_audio(this: &Meter) -> JsValue;
    #[wasm_bindgen(method,getter=cachedImage)]
    fn cached_image(this: &Meter) -> JsValue;
    #[wasm_bindgen(method,getter=outAudio)]
    fn out_audio(this: &Meter) -> f64;
    #[wasm_bindgen(method,getter=outImage)]
    fn out_image(this: &Meter) -> f64;
}

#[wasm_bindgen]
pub fn pricing_media_cost(id: &str, usage: &JsValue, per_minute: &JsValue) -> Option<f64> {
    let meter = get(usage, "media");
    if !meter.is_truthy() {
        return None;
    }
    if Object::values(meter.unchecked_ref::<Object>())
        .iter()
        .any(|v| v.as_f64().is_some_and(|n| !(0.0..=MAX_SAFE).contains(&n)))
    {
        return None;
    }
    let meter = meter.unchecked_ref::<Meter>();
    let model = media_model(id);
    let chars = meter.characters();
    if chars.is_truthy() && matches!(model, "tts-1" | "tts-1-hd") {
        return Some(number(chars) * if model == "tts-1" { 15. } else { 30. } / 1e6);
    }
    let seconds = meter.seconds();
    if !seconds.is_undefined() {
        if live(model) {
            let seconds = number(seconds);
            let paused = meter.paused();
            let paused = Math::min(if nullish(&paused) { 0. } else { number(paused) }, seconds);
            return Some(((seconds - paused) * 0.05 + paused * 0.02) / 60.);
        }
        // Model names come from history. Do not intern arbitrary keys.
        let rate = Reflect::get(per_minute, &model.into())
            .unwrap_throw()
            .as_f64()?;
        return Some(number(seconds) * rate / 60.);
    }
    let audio = meter.audio();
    let image = meter.image();
    let cached_audio = meter.cached_audio();
    let cached_image = meter.cached_image();
    if cached_audio.gt(&audio) || cached_image.gt(&image) {
        return None;
    }
    let (audio, image) = (number(audio), number(image));
    let (cached_audio, cached_image) = (number(cached_audio), number(cached_image));
    let out_audio = meter.out_audio();
    let out_image = meter.out_image();
    let cached = get(usage, "cached");
    let cached = if nullish(&cached) { 0. } else { number(cached) };
    let text = number(get(usage, "input")) - audio - image;
    let text_out = number(get(usage, "output")) - out_audio - out_image;
    let cached_text = Math::min(text, cached - cached_audio - cached_image);
    if text < 0. || text_out < 0. || cached_text < 0. {
        return None;
    }
    let [[ti, tc, to], [ai, ac, ao], [ii, ic, io]] = media_rates(model)?;
    // Keep the order of the original sum, including zero-priced modalities.
    Some(
        ((text - cached_text) * ti
            + cached_text * tc
            + text_out * to
            + (audio - cached_audio) * ai
            + cached_audio * ac
            + out_audio * ao
            + (image - cached_image) * ii
            + cached_image * ic
            + out_image * io)
            / 1e6,
    )
}

// The selector displays base quotes even when historical billing lacks a
// complete tariff. A pair must never be used to infer cache or tool fees.
fn audio_quote(model: &str) -> bool {
    let Some(suffix) = model
        .strip_prefix("gpt-realtime")
        .or_else(|| model.strip_prefix("gpt-audio"))
    else {
        return false;
    };
    let version = suffix.strip_suffix("-mini").unwrap_or(suffix);
    version.is_empty()
        || version
            .strip_prefix('-')
            .is_some_and(|v| !v.is_empty() && v.bytes().all(|b| b == b'.' || b.is_ascii_digit()))
}

fn pair(input: f64, output: f64) -> JsValue {
    obj(&[("input", input.into()), ("output", output.into())])
}

fn unit_price(amount: f64, unit: &str) -> JsValue {
    obj(&[("amount", amount.into()), ("unit", unit.into())])
}

#[wasm_bindgen]
pub fn pricing_quote(id: &str, openai: bool, base: &str, per_minute: &Object) -> JsValue {
    if id == "@openrouter:openai/gpt-oss-20b" {
        return pair(0.03, 0.13);
    }
    if !openai {
        return JsValue::UNDEFINED;
    }
    match base {
        "gpt-5.3-codex" | "gpt-5.2" => pair(1.75, 14.),
        "gpt-5.2-pro" => pair(21., 168.),
        "gpt-5.1" | "gpt-5" => pair(1.25, 10.),
        "gpt-5-mini" => pair(0.25, 2.),
        "gpt-5-nano" => pair(0.05, 0.4),
        "gpt-4.1" | "o3" => pair(2., 8.),
        "gpt-4.1-mini" => pair(0.4, 1.6),
        "gpt-4.1-nano" => pair(0.1, 0.4),
        "gpt-4o" => pair(2.5, 10.),
        "gpt-4o-mini" => pair(0.15, 0.6),
        "o3-mini" | "o4-mini" => pair(1.1, 4.4),
        "omni-moderation" | "omni-moderation-latest" => pair(0., 0.),
        _ if Object::has_own(per_minute, &base.into()) => {
            unit_price(number(get(per_minute, base)), "/min")
        }
        _ if live(base) => unit_price(0.05, "/min"),
        _ if image_two(base) => pair(8., 30.),
        "gpt-image-1" => pair(10., 40.),
        "gpt-image-1.5" => pair(8., 32.),
        _ if audio_quote(base) => {
            if base.ends_with("-mini") {
                pair(10., 20.)
            } else {
                pair(32., 64.)
            }
        }
        "tts-1" | "tts-1-1106" => unit_price(15., "/1M car."),
        "tts-1-hd" | "tts-1-hd-1106" => unit_price(30., "/1M car."),
        _ => JsValue::UNDEFINED,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absence_is_not_a_free_or_uncached_request() {
        let missing = f64::NAN;
        assert_eq!(pricing_request_fields(10., missing, missing, missing), 0);
        assert_eq!(
            pricing_request_fields(10., 0., 0., 0.),
            VALID_CACHE | VALID_CALLS | VALID_REPORT
        );
    }

    #[test]
    fn only_reports_allow_fractions_and_counts_never_wrap() {
        assert_eq!(pricing_request_fields(10., 0.5, 0.5, 0.5), VALID_REPORT);
        assert_eq!(
            pricing_request_fields(10., 11., MAX_SAFE + 1., f64::INFINITY),
            0
        );
        assert_eq!(
            pricing_request_fields(MAX_SAFE, MAX_SAFE, MAX_SAFE, MAX_SAFE + 1.),
            VALID_CACHE | VALID_CALLS
        );
    }

    #[test]
    fn timestamps_clip_before_selecting_the_utc_hour() {
        // Wednesday, 1969-12-31, 01:00 UTC.
        let start = -23. * 3_600_000.;
        assert!(!peak_millis(start - 1.));
        assert!(peak_millis(start - 0.5));
        assert!(!peak_millis(f64::NAN));
        assert!(!peak_millis(8.64e15 + 3_600_000.));
    }

    #[test]
    fn peak_uses_half_open_utc_windows_on_weekdays() {
        for day in 0..7 {
            for hour in 0..24 {
                let expected = day != 0 && day != 6 && [1, 2, 3, 6, 7, 8, 9].contains(&hour);
                assert_eq!(peak(day, hour), expected, "day {day}, hour {hour}");
            }
        }
    }

    #[test]
    fn media_ids_strip_one_openai_prefix_and_one_snapshot_suffix() {
        for (id, expected) in [
            ("@paint:openai:gpt-image-2-2026-12-23", "gpt-image-2"),
            (
                "@paint:openrouter:gpt-image-2",
                "@paint:openrouter:gpt-image-2",
            ),
            ("tts-1-hd-1106", "tts-1-hd"),
            ("tts-1-1106-2026-01-01", "tts-1-1106"),
            ("😀-2026-1-01", "😀-2026-1-01"),
            ("é-2026-01-01", "é"),
        ] {
            assert_eq!(media_model(id), expected);
        }
    }

    #[test]
    fn selector_audio_quotes_require_a_recognized_suffix() {
        assert!(audio_quote("gpt-realtime-2.1-mini"));
        assert!(audio_quote("gpt-audio"));
        assert!(!audio_quote("gpt-audio-preview"));
        assert!(!audio_quote("gpt-realtime-mini-2"));
    }

    #[test]
    fn image_base_quote_does_not_imply_a_token_tariff() {
        assert!(media_rates("gpt-image-1.5").is_none());
    }
}
