use super::*;
use crate::{arr, call};
use js_sys::{RegExp, Set, Uint32Array, WeakMap};
use std::collections::HashSet;

thread_local! {
    static MARKS:RegExp=RegExp::new(r"\p{M}","gu");
    // These ranges have no combining marks or canonical decompositions.
    // Stop at the first exception and use the complete Unicode path below.
    static NEEDS_FOLD:RegExp=RegExp::new(r"[^\x00-\x7f\u3000-\u3029\u3400-\u9fff\uff01-\uff60]","");
    static LATIN:RegExp=RegExp::new(r"[\u00c0-\u00ff]","");
    static OTHER:RegExp=RegExp::new(r"[\u0100-\uffff]","");
    static OTHER_SCRIPT:RegExp=RegExp::new(r"[^\x00-\xff\u0300-\u036f\u2000-\u206f]","");
    static LATIN_MARKS:RegExp=RegExp::new(r"[\u0300-\u036f]","g");
    static NORMALIZED:WeakMap<JsValue,JsValue>=WeakMap::new_typed();
}

// Use the engine's Unicode tables in both the worker and the main window.
#[wasm_bindgen]
pub fn unicode_fold(text: &JsString) -> JsString {
    MARKS.with(|marks| {
        text.to_lower_case()
            .normalize("NFD")
            .replace_by_pattern(marks, "")
    })
}

#[wasm_bindgen]
pub fn indexable_query(term: &JsString) -> bool {
    let Some(matches) = unicode_fold(term).match_(&RegExp::new(r"[\p{L}\p{N}]+", "gu")) else {
        return false;
    };
    let words: &Array = matches.unchecked_ref();
    words.length() <= 64
        && words.iter().all(|word| {
            word.unchecked_ref::<JsString>().length() < 256
                && word.as_string().is_some_and(|utf8| utf8.len() < 256)
        })
}

#[wasm_bindgen]
pub fn fold_chat(text: &JsString, latin: &Function) -> Result<JsString, JsValue> {
    if NEEDS_FOLD.with(|p| text.match_(p).is_none()) {
        return Ok(text.to_lower_case());
    }
    if LATIN.with(|p| text.match_(p).is_some()) && OTHER.with(|p| text.match_(p).is_none()) {
        let result = latin.call1(&JsValue::UNDEFINED, text)?;
        if result.is_string() {
            return Ok(result.unchecked_into());
        }
    }
    // Latin-1 with decomposed accents and typographic punctuation still
    // needs NFD, but all its combining marks belong to a single range.
    if OTHER_SCRIPT.with(|p| text.match_(p).is_none()) {
        let value = text.to_lower_case().normalize("NFD");
        return Ok(LATIN_MARKS.with(|marks| value.replace_by_pattern(marks, "")));
    }
    Ok(unicode_fold(text))
}

const SIDES: [(&str, &str); 2] = [("prompt", "favoritePrompt"), ("answer", "favoriteAnswer")];

fn location(chat: &JsValue, index: f64, side: &str) -> JsValue {
    obj(&[
        ("chat", chat.clone()),
        ("index", index.into()),
        ("side", side.into()),
    ])
}

// Marshal only positions to the browser. A full index can contain hundreds
// of thousands of messages, while a page normally needs just 40 JS objects.
// The flags on input are text present (prompt, answer), then favorite for
// each side. Each output triple is [chat, turn, title/side/favorite flags].
#[wasm_bindgen]
pub fn search_positions(lengths: &[u32], facts: &[u8]) -> Result<Vec<u32>, JsValue> {
    let mut result =
        Vec::with_capacity(lengths.len().saturating_add(facts.len()).saturating_mul(3));
    let mut tail = facts;
    for (chat, &n) in lengths.iter().enumerate() {
        let (turns, next) = tail
            .split_at_checked(n as usize)
            .ok_or_else(|| err("Índice de mensagens inválido."))?;
        tail = next;
        let first = turns.first().copied().unwrap_or(0);
        result.extend([
            chat as u32,
            if n == 0 { u32::MAX } else { 0 },
            4 | u32::from((first & 4) >> 1),
        ]);
        for (turn, &flags) in turns.iter().enumerate().rev() {
            if flags & 1 != 0 {
                result.extend([chat as u32, turn as u32, u32::from((flags & 4) >> 1)]);
            }
            if flags & 2 != 0 {
                result.extend([chat as u32, turn as u32, 1 | u32::from((flags & 8) >> 2)]);
            }
        }
    }
    if !tail.is_empty() {
        return Err(err("Índice de mensagens incompleto."));
    }
    Ok(result)
}

fn snippet(text: &JsString, position: i32, message: &JsValue) -> JsValue {
    let start = (position - 42).max(0) as u32;
    let mut snippet = text.slice(start, start + 155);
    if snippet.length() == 0 && message.is_truthy() {
        let file = get(&get(&get(message, "files"), "0"), "name");
        snippet = if file.is_truthy() {
            file.unchecked_into()
        } else {
            "Anexo".into()
        };
    }
    if start > 0 {
        JsString::from("…").concat(&snippet).into()
    } else {
        snippet.into()
    }
}

#[wasm_bindgen]
pub fn ranked_hits(
    latin: &Function,
    read: &Function,
    ids: &Uint32Array,
    scope: &Set,
    term: &JsString,
    favorites: bool,
    limit: f64,
) -> Result<Array, JsValue> {
    let hits = Array::new();
    let mut seen = HashSet::new();
    let mut chats = Ids::default();
    let folded = unicode_fold(term);
    let first = folded
        .match_(&RegExp::new(r"[\p{L}\p{N}]+", "u"))
        .and_then(|m| get(&m, "0").as_string())
        .unwrap_or_default();
    for i in 0..ids.length() {
        let doc = read.call1(&JsValue::UNDEFINED, &ids.get_index(i).into())?;
        if !doc.is_truthy() {
            continue;
        }
        let chat = get(&doc, "chat");
        let id = get(&chat, "id");
        if !scope.has(&id) || (favorites && !get(&doc, "favorite").is_truthy()) {
            continue;
        }
        let index = get(&doc, "index").as_f64().unwrap_or(-1.);
        let answer = get(&doc, "side") == "answer";
        if !seen.insert((chats.intern(id), index.to_bits(), answer)) {
            continue;
        }
        let text = get(&doc, "text");
        let folded = fold_chat(text.unchecked_ref(), latin)?;
        let hit = location(&chat, index, if answer { "answer" } else { "prompt" });
        put(
            &hit,
            "snippet",
            snippet(
                text.unchecked_ref(),
                folded.index_of(&first, 0),
                &JsValue::UNDEFINED,
            ),
        );
        hits.push(&hit);
        if hits.length() as f64 == limit {
            break;
        }
    }
    Ok(hits)
}

fn normalized(latin: &Function, message: &JsValue) -> Result<JsString, JsValue> {
    NORMALIZED.with(|cache| {
        let mut value = cache.get(message);
        if value.is_undefined() {
            value = fold_chat(get(message, "text").unchecked_ref(), latin)?.into();
            cache.set(message, &value);
        }
        Ok(value.unchecked_into())
    })
}

#[wasm_bindgen]
pub fn search_messages(
    host: &JsValue,
    list: &Array,
    query: &JsString,
    favorites: bool,
    limit: f64,
) -> Result<Array, JsValue> {
    let hits = Array::new();
    let latin: Function = get(host, "foldLatin").unchecked_into();
    let term = unicode_fold(&query.trim());
    let words: Vec<_> = term
        .split_by_pattern(&RegExp::new(r"\s+", ""))
        .iter()
        .filter_map(|w| w.as_string())
        .filter(|s| !s.is_empty())
        .collect();
    let matches = |text: &JsString| words.iter().all(|word| text.index_of(word, 0) >= 0);
    for chat in list.iter() {
        let title = call(host, "title", &[&chat])?;
        let name = unicode_fold(title.unchecked_ref());
        let title_match = !words.is_empty() && matches(&name);
        let turns = arr(&chat, "turns");
        if turns.length() == 0 && title_match && !favorites {
            let hit = location(&chat, -1., "prompt");
            put(&hit, "snippet", title);
            hits.push(&hit);
            if hits.length() as f64 >= limit {
                return Ok(hits);
            }
        }
        for i in (0..turns.length()).rev() {
            let turn = turns.get(i);
            for (side, key) in SIDES {
                if favorites && !get(&turn, key).is_truthy() {
                    continue;
                }
                let message = get(&turn, side);
                let pos = if let Some(first) = words.first() {
                    let text = normalized(&latin, &message)?;
                    if !(title_match && i == 0 && side == "prompt") && !matches(&text) {
                        continue;
                    }
                    text.index_of(first, 0)
                } else {
                    0
                };
                let hit = location(&chat, i as f64, side);
                put(
                    &hit,
                    "snippet",
                    snippet(get(&message, "text").unchecked_ref(), pos, &message),
                );
                hits.push(&hit);
                if hits.length() as f64 >= limit {
                    return Ok(hits);
                }
            }
        }
    }
    Ok(hits)
}
