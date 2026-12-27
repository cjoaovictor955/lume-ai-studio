use super::*;
use crate::{arr, call};
use js_sys::{RegExp, Set, Uint32Array, WeakMap};
use std::collections::HashSet;

thread_local! {
    static MARKS:RegExp=RegExp::new(r"\p{M}","gu");
    static LATIN:RegExp=RegExp::new(r"[\u00c0-\u00ff]","");
    static OTHER:RegExp=RegExp::new(r"[\u0100-\uffff]","");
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
    if LATIN.with(|p| text.match_(p).is_some()) && OTHER.with(|p| text.match_(p).is_none()) {
        let result = latin.call1(&JsValue::UNDEFINED, text)?;
        if result.is_string() {
            return Ok(result.unchecked_into());
        }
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

fn document(chat: &JsValue, index: f64, side: &str, text: JsValue, favorite: bool) -> JsValue {
    let doc = location(chat, index, side);
    put(&doc, "text", text);
    put(&doc, "favorite", favorite);
    doc
}

#[wasm_bindgen]
pub fn search_documents(list: &Array, title: &Function) -> Result<Array, JsValue> {
    let docs = Array::new();
    for chat in list.iter() {
        let turns = arr(&chat, "turns");
        let index = if turns.length() == 0 { -1. } else { 0. };
        let favorite = get(&turns.get(0), "favoritePrompt").is_truthy();
        docs.push(&document(
            &chat,
            index,
            "prompt",
            title.call1(&JsValue::UNDEFINED, &chat)?,
            favorite,
        ));
        for i in (0..turns.length()).rev() {
            let turn = turns.get(i);
            for (side, key) in SIDES {
                let text = get(&get(&turn, side), "text");
                if text.is_truthy() {
                    docs.push(&document(
                        &chat,
                        i as f64,
                        side,
                        text,
                        get(&turn, key).is_truthy(),
                    ));
                }
            }
        }
    }
    Ok(docs)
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
    docs: &Array,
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
        let doc = docs.get(ids.get_index(i));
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
