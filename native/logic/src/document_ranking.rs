//! Unicode fallback for the compact UTF-8 passage scorer. Keep strings and
//! regex matches in the JS engine, including documents outside the Latin path.
use crate::versions::search::unicode_fold;
use js_sys::{Array, Function, JsString, RegExp, Set};
use wasm_bindgen::prelude::*;

thread_local! {
    static WORDS: RegExp = RegExp::new(r"[\p{L}\d_-]{2,}", "gu");
    static SEPARATORS: RegExp = RegExp::new("^[-_]+$", "");
    static PAGE: RegExp = RegExp::new(r"\b(?:pagina|pag|page)\.?\s*(\d+)", "");
}

fn words(key: &JsString) -> Array {
    WORDS
        .with(|re| key.match_(re))
        .map_or_else(Array::new, JsCast::unchecked_into)
}

fn separators(word: &JsValue) -> bool {
    SEPARATORS.with(|re| word.unchecked_ref::<JsString>().search(re) == 0)
}

/// Ignore common words unless they are the only search terms. The query
/// limit applies before normalization, in UTF-16 units.
#[wasm_bindgen]
pub fn document_terms(query: &JsString, common: &Set) -> Array {
    let seen = Set::new(&JsValue::UNDEFINED);
    let ignored = Array::new();
    let terms = Array::new();
    for word in words(&unicode_fold(&query.slice(0, 2000))).iter() {
        if seen.has(&word) || separators(&word) {
            continue;
        }
        seen.add(&word);
        if common.has(&word) {
            if ignored.length() < 24 {
                ignored.push(&word);
            }
        } else if terms.push(&word) == 24 {
            break;
        }
    }
    if terms.length() == 0 {
        ignored
    } else {
        terms
    }
}

// Distinct query terms mean only the first term can restart the phrase.
// Skip punctuation-only tokens and non-query stop words, as in passage.rs.
fn adjacent(tokens: &Array, terms: &Array, common: &Set) -> bool {
    let first = terms.get(0);
    let count = terms.length();
    let mut next = 0;
    for word in tokens.iter() {
        if word == terms.get(next) {
            next += 1;
            if next == count {
                return true;
            }
        } else if next != 0 && word == first {
            next = 1;
        } else if next != 0
            && !(separators(&word) || common.has(&word) && !terms.includes(&word, 0))
        {
            next = 0;
        }
    }
    false
}

/// Same return convention as passage.rs, using the host's Unicode tables.
#[wasm_bindgen]
pub fn document_bonus(key: &JsString, terms: &Array, matches: &Array, common: &Set) -> f64 {
    let count = terms.length();
    let tokens = words(key);
    let whole = matches
        .iter()
        .filter(|term| tokens.includes(term, 0))
        .count() as u32;
    if count > 1 && whole == count && adjacent(&tokens, terms, common) {
        f64::from(whole) + 0.25
    } else {
        f64::from(whole)
    }
}

/// Unlike relevance terms, an explicit page can occur anywhere in the
/// query. Zero means all pages, including when no page was specified.
#[wasm_bindgen]
pub fn document_pdf_page(query: &JsString, count: u32) -> Result<u32, JsValue> {
    let key = unicode_fold(query);
    let Some(found) = PAGE.with(|re| key.match_(re)) else {
        return Ok(0);
    };
    // Number() accepts leading zeroes and overflows to Infinity. Reject an
    // out-of-range request before narrowing it to the PDF page index.
    let page = found.unchecked_ref::<Array>().get(1).unchecked_into_f64();
    if page > f64::from(count) {
        return Err(crate::err(&format!(
            "PDF com {count} páginas. Escolha outra página."
        )));
    }
    Ok(page as u32)
}

#[wasm_bindgen]
extern "C" {
    type Passage;
    #[wasm_bindgen(method, getter)]
    fn score(this: &Passage) -> f64;
}

fn position(len: u32, score: f64, existing: impl Fn(u32) -> f64) -> Option<u32> {
    // Later ties go behind all earlier hits, including at the cutoff.
    let mut slot = len;
    while slot > 0 && existing(slot - 1) < score {
        slot -= 1;
    }
    (slot < 4).then_some(slot)
}

/// Only read scores. The host detaches the winning text after admission.
#[wasm_bindgen]
pub fn document_slot(
    best: &Array,
    score: f64,
    has_terms: bool,
    whole_only: bool,
    page: bool,
) -> Option<u32> {
    if (score == 0. || score.is_nan()) && (whole_only || has_terms && !page) {
        return None;
    }
    position(best.length(), score, |i| {
        best.get(i).unchecked_ref::<Passage>().score()
    })
}

const WIDTH: u32 = 2400;
const STRIDE: u32 = 2150;

fn windows<E>(
    length: u32,
    done: bool,
    unit: impl Fn(u32) -> u16,
    mut offer: impl FnMut(u32, u32) -> Result<bool, E>,
) -> Result<u32, E> {
    let mut start = 0;
    while length - start > WIDTH || (done && start < length) {
        let final_window = length - start <= WIDTH;
        let mut end = if final_window { length } else { start + WIDTH };
        if !final_window && (0xd800..=0xdbff).contains(&unit(end - 1)) {
            end -= 1;
        }
        if offer(start, end)? || final_window {
            return Ok(length);
        }
        start += STRIDE;
        if (0xdc00..=0xdfff).contains(&unit(start)) {
            start -= 1;
        }
    }
    Ok(start)
}

/// Index the retained prefix and newly decoded chunk as a single UTF-16
/// sequence. A decoder never splits a scalar between these two strings.
#[wasm_bindgen]
pub fn document_windows(
    prefix: &JsString,
    chunk: &JsString,
    done: bool,
    offer: &Function,
) -> Result<u32, JsValue> {
    let split = prefix.length();
    windows(
        split + chunk.length(),
        done,
        |at| {
            if at < split {
                prefix.char_code_at(at) as u16
            } else {
                chunk.char_code_at(at - split) as u16
            }
        },
        |start, end| {
            offer
                .call2(&JsValue::UNDEFINED, &start.into(), &end.into())
                .map(|complete| complete.is_truthy())
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ties_stay_in_input_order_at_the_cutoff() {
        let sorted = [3., 2., 2., 1.];
        let at = |i: u32| sorted[i as usize];
        assert_eq!(position(4, 1., at), None);
        assert_eq!(position(4, 2., at), Some(3));
        assert_eq!(position(4, 4., at), Some(0));
    }

    #[test]
    fn incomplete_window_is_retained_until_the_final_chunk() {
        let mut hits = Vec::new();
        for (done, expected) in [(false, 0), (true, WIDTH)] {
            let rest = windows(
                WIDTH,
                done,
                |_| 0,
                |start, end| {
                    hits.push((start, end));
                    Ok::<_, ()>(false)
                },
            )
            .unwrap();
            assert_eq!(rest, expected);
        }
        assert_eq!(hits, [(0, WIDTH)]);
    }

    #[test]
    fn both_window_edges_avoid_splitting_pairs() {
        let mut hits = Vec::new();
        let unit = |i| match i {
            2149 | 2399 => 0xd83e,
            2150 | 2400 => 0xdd8b,
            _ => 0x20,
        };
        let rest = windows(5000, true, unit, |start, end| {
            hits.push((start, end));
            Ok::<_, ()>(hits.len() == 2)
        })
        .unwrap();
        assert_eq!(hits, [(0, 2399), (2149, 4549)]);
        assert_eq!(rest, 5000);
    }
}
