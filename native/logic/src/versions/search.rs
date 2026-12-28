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
    static PUNCTUATED:JsValue="punctuated".into();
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
    // Tantivy does not store token positions or punctuation. Do not drop
    // quoted phrases or turn searches for e.g. C++ or C# into a search for C.
    if term.search(&RegExp::new(r#""[^"]+"|[+#]"#, "")) >= 0 {
        return false;
    }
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
    if NEEDS_FOLD.with(|p| text.search(p) < 0) {
        return Ok(text.to_lower_case());
    }
    if LATIN.with(|p| text.search(p) >= 0) {
        // Use the first non-Latin-1 character only to select a candidate.
        // The native converter checks the entire input before returning a key.
        let other = OTHER.with(|p| text.search(p));
        let result = if other < 0 {
            latin.call1(&JsValue::UNDEFINED, text)?
        } else if (0x2010..=0x2026).contains(&(text.char_code_at(other as u32) as u32)) {
            PUNCTUATED.with(|mode| latin.call2(&JsValue::UNDEFINED, text, mode))?
        } else {
            JsValue::UNDEFINED
        };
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

#[derive(PartialEq)]
enum Field {
    All,
    Title,
    Prompt,
    Answer,
}

impl Field {
    fn parse(value: &str) -> Self {
        match value {
            "title" => Self::Title,
            "prompt" => Self::Prompt,
            "answer" => Self::Answer,
            _ => Self::All,
        }
    }
    fn accepts(&self, flags: u32) -> bool {
        match self {
            Self::All => true,
            Self::Title => flags & 4 != 0,
            Self::Prompt => flags & 5 == 0,
            Self::Answer => flags & 1 != 0,
        }
    }
}

// The catalog arrives newest first. Each chat's documents are contiguous,
// with newer turns first. Select just the requested page before calling back
// into JS for snippets. Never truncate the ranked input before filtering.
#[wasm_bindgen]
pub fn search_page(
    positions: &[u32],
    ids: &[u32],
    scope: &[u8],
    field: &str,
    favorites: bool,
    recent: bool,
    limit: u32,
) -> Vec<u32> {
    let field = Field::parse(field);
    // Only a title and the first prompt can share a destination. ranked_hits
    // removes this duplicate, so two candidates per result are sufficient.
    let cap = ids.len().min(limit.saturating_mul(2) as usize);
    let mut page = Vec::with_capacity(cap);
    if cap == 0 {
        return page;
    }
    for &id in ids {
        let Some(offset) = (id as usize).checked_mul(3) else {
            continue;
        };
        let Some(&[chat, _, flags]) = positions.get(offset..).and_then(|p| p.first_chunk::<3>())
        else {
            continue;
        };
        let Some(&visible) = scope.get(chat as usize) else {
            continue;
        };
        if visible & 1 == 0 || !field.accepts(flags) {
            continue;
        }
        if favorites
            && (if field == Field::Title {
                visible & 2 == 0
            } else {
                flags & 2 == 0
            })
        {
            continue;
        }
        page.push(id);
        if !recent && page.len() == cap {
            break;
        }
    }
    if recent {
        // Doc IDs put a chat title first for indexing. Chronologically, its
        // destination is the oldest prompt, behind actual prompt text.
        let key = |id: &u32| {
            let at = *id as usize * 3;
            let flags = positions[at + 2];
            let side = if flags & 4 != 0 { 1 } else { 2 * (flags & 1) };
            (positions[at], std::cmp::Reverse(positions[at + 1]), side)
        };
        if page.len() > cap {
            page.select_nth_unstable_by_key(cap, key);
            page.truncate(cap);
        }
        page.sort_unstable_by_key(key);
    }
    page
}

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

// Normalization may remove combining marks or expand a single character.
// Resolve only the matched prefix, in bounded UTF-16 blocks, for visible hits.
fn source_offset(text: &JsString, key: &JsString, position: i32) -> i32 {
    if position <= 0 || key.length() == text.length() {
        return position;
    }
    let mut left = position as u32;
    let mut start = 0;
    while start < text.length() {
        let mut end = (start + 4096).min(text.length());
        if end < text.length() && (text.char_code_at(end - 1) as u16 & 0xfc00) == 0xd800 {
            end -= 1;
        }
        let len = unicode_fold(&text.slice(start, end)).length();
        if left < len {
            // Find the last boundary with no more than 'left' folded units.
            while end - start > 1 {
                let mid = start + (end - start) / 2;
                let n = unicode_fold(&text.slice(start, mid)).length();
                if n > left {
                    end = mid;
                } else {
                    start = mid;
                    left -= n;
                }
            }
            return start as i32;
        }
        start = end;
        left -= len;
    }
    position
}

fn snippet(text: &JsString, position: i32, message: &JsValue) -> JsValue {
    let mut start = (position - 42).max(0) as u32;
    if start > 0 && (text.char_code_at(start) as u16 & 0xfc00) == 0xdc00 {
        start -= 1;
    }
    let mut end = (start + 155).min(text.length());
    if end > 0 && end < text.length() && (text.char_code_at(end - 1) as u16 & 0xfc00) == 0xd800 {
        end -= 1;
    }
    let mut snippet = text.slice(start, end);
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
                source_offset(text.unchecked_ref(), &folded, folded.index_of(&first, 0)),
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

fn literal_words(query: &JsString) -> Vec<String> {
    let folded = unicode_fold(&query.trim());
    if folded.search(&RegExp::new(r#""[^"]+""#, "")) >= 0 {
        if let Some(matches) = folded.match_(&RegExp::new(r#""[^"]+"|[^\s"]+"#, "gu")) {
            let words: Vec<_> = matches
                .unchecked_ref::<Array>()
                .iter()
                .filter_map(|v| v.as_string())
                .map(|w| w.trim_matches('"').trim().to_owned())
                .filter(|w| !w.is_empty())
                .collect();
            if !words.is_empty() {
                return words;
            }
        }
    }
    folded
        .split_by_pattern(&RegExp::new(r"\s+", ""))
        .iter()
        .filter_map(|word| word.as_string())
        .filter(|word| !word.is_empty())
        .collect()
}

fn position(text: &JsString, words: &[String]) -> Option<i32> {
    let (first, rest) = words.split_first()?;
    let pos = text.index_of(first, 0);
    (pos >= 0 && rest.iter().all(|word| text.index_of(word, 0) >= 0)).then_some(pos)
}

// The flat index already exists while Tantivy starts. Reject a group in
// one browser string operation, then verify matches within single messages.
// A newline separates words and Unicode case contexts across boundaries.
#[wasm_bindgen]
pub fn literal_ids(texts: &Array, query: &JsString, limit: u32) -> Vec<u32> {
    let words = literal_words(query);
    let mut ids = Vec::new();
    if words.is_empty() || limit == 0 {
        return ids;
    }
    let len = texts.length();
    let mut start = 0;
    while start < len {
        let mut end = start;
        let mut size = 0u32;
        while end < len && end - start < 128 {
            size = size.saturating_add(texts.get(end).unchecked_ref::<JsString>().length());
            if size > 65_536 && end != start {
                break;
            }
            end += 1;
        }
        if end == start + 1
            || position(&unicode_fold(&texts.slice(start, end).join("\n")), &words).is_some()
        {
            for i in start..end {
                if position(&unicode_fold(texts.get(i).unchecked_ref()), &words).is_some() {
                    ids.push(i);
                    if ids.len() == limit as usize {
                        return ids;
                    }
                }
            }
        }
        start = end;
    }
    ids
}

#[wasm_bindgen]
pub fn search_messages(
    host: &JsValue,
    list: &Array,
    query: &JsString,
    favorites: bool,
    limit: f64,
    field: &str,
) -> Result<Array, JsValue> {
    let field = Field::parse(field);
    let hits = Array::new();
    if limit <= 0. {
        return Ok(hits);
    }
    let latin: Function = get(host, "foldLatin").unchecked_into();
    let words = literal_words(query);
    for chat in list.iter() {
        let turns = arr(&chat, "turns");
        if field == Field::Title {
            if favorites && !get(&chat, "starred").is_truthy() {
                continue;
            }
            let title = call(host, "title", &[&chat])?;
            let pos = if words.is_empty() {
                0
            } else {
                let Some(pos) = position(&unicode_fold(title.unchecked_ref()), &words) else {
                    continue;
                };
                pos
            };
            let hit = location(&chat, if turns.length() == 0 { -1. } else { 0. }, "prompt");
            put(
                &hit,
                "snippet",
                snippet(title.unchecked_ref(), pos, &JsValue::UNDEFINED),
            );
            hits.push(&hit);
            if hits.length() as f64 >= limit {
                break;
            }
            continue;
        }
        let matching_title = if field != Field::All || words.is_empty() {
            None
        } else {
            let title = call(host, "title", &[&chat])?;
            position(&unicode_fold(title.unchecked_ref()), &words).map(|pos| (title, pos))
        };
        if turns.length() == 0 && !favorites {
            let Some((title, _)) = matching_title else {
                continue;
            };
            let hit = location(&chat, -1., "prompt");
            put(&hit, "snippet", title);
            hits.push(&hit);
            if hits.length() as f64 >= limit {
                return Ok(hits);
            }
            continue;
        }
        for i in (0..turns.length()).rev() {
            let turn = turns.get(i);
            for (side, key) in SIDES {
                if !field.accepts(u32::from(side == "answer")) {
                    continue;
                }
                if favorites && !get(&turn, key).is_truthy() {
                    continue;
                }
                let message = get(&turn, side);
                let pos = if words.is_empty() {
                    Some(0)
                } else {
                    let key = normalized(&latin, &message)?;
                    position(&key, &words)
                        .map(|pos| source_offset(get(&message, "text").unchecked_ref(), &key, pos))
                };
                let excerpt = if let Some(pos) = pos {
                    snippet(get(&message, "text").unchecked_ref(), pos, &message)
                } else if i == 0 && side == "prompt" {
                    // A title-only match still opens the first prompt, but
                    // its preview must show what actually matched.
                    let Some((title, pos)) = &matching_title else {
                        continue;
                    };
                    snippet(title.unchecked_ref(), *pos, &JsValue::UNDEFINED)
                } else {
                    continue;
                };
                let hit = location(&chat, i as f64, side);
                put(&hit, "snippet", excerpt);
                hits.push(&hit);
                if hits.length() as f64 >= limit {
                    return Ok(hits);
                }
            }
        }
    }
    Ok(hits)
}
