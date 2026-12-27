//! Lazy, per-dialog index of an immutable conversation. Store positions in
//! reverse order so paging and refining a query can resume the same scan.
use super::*;
use js_sys::JsString;

const CODE: u8 = 8;

// Read a label or one byte of flags in a single host call. No JS handle
// to a turn, its attachments or its answer needs to be held per entry.
#[wasm_bindgen]
extern "C" {
    type Source;
    #[wasm_bindgen(method, structural)]
    fn name(this: &Source, index: u32) -> JsString;
    #[wasm_bindgen(method, structural)]
    fn flags(this: &Source, index: u32) -> u8;
    #[wasm_bindgen(method, structural)]
    fn code(this: &Source, index: u32) -> bool;
    type Text;
    #[wasm_bindgen(method,js_name=includes)]
    fn contains_text(this: &Text, word: &JsString) -> bool;
    #[wasm_bindgen(method,js_name=startsWith)]
    fn prefixed(this: &Text, word: &JsString) -> bool;
}

// Short Latin prompts are common. Fold them in-place in Rust; all other
// strings use the same Unicode tables as history search. A replacement
// character might denote a lone UTF-16 surrogate, so it always falls back.
enum Key {
    Latin(String),
    Unicode(JsString),
}
impl Key {
    fn new(name: &JsString) -> Self {
        if name.length() <= 1024 {
            let mut s = String::from(name);
            if s.is_ascii() {
                s.make_ascii_lowercase();
                return Self::Latin(s);
            }
            // NFD base characters for decomposable Latin-1 letters. Other
            // symbols (e.g. ×, ß, ø) must keep their exact Unicode spelling.
            const BASE: &[u8; 32] = b"aaaaaa?ceeeeiiii?nooooo??uuuuy?y";
            let mut bytes = s.into_bytes();
            let (mut read, mut write) = (0, 0);
            while read < bytes.len() {
                let byte = bytes[read];
                read += 1;
                // C3 80..BF is the UTF-8 range U+00C0..U+00FF. The input
                // came from String, so a leading C3 has a continuation byte.
                bytes[write] = if byte.is_ascii() {
                    byte.to_ascii_lowercase()
                } else if byte == 0xc3
                    && bytes[read] != 0x9f
                    && BASE[bytes[read] as usize & 31] != b'?'
                {
                    let base = BASE[bytes[read] as usize & 31];
                    read += 1;
                    base
                } else {
                    return Self::Unicode(crate::versions::search::unicode_fold(name));
                };
                write += 1;
            }
            bytes.truncate(write);
            if let Ok(key) = String::from_utf8(bytes) {
                return Self::Latin(key);
            }
        }
        Self::Unicode(crate::versions::search::unicode_fold(name))
    }
}

#[derive(Default)]
struct Entry {
    key: Option<Key>,
    flags: Option<u8>,
    code: Option<bool>,
}

impl Entry {
    fn qualifies(
        &mut self,
        source: &Source,
        index: u32,
        filter: u8,
        word: &JsString,
        needle: &str,
    ) -> bool {
        if filter != 0
            && filter != CODE
            && *self.flags.get_or_insert_with(|| source.flags(index)) & filter == 0
        {
            return false;
        }
        if !needle.is_empty() {
            match self
                .key
                .get_or_insert_with(|| Key::new(&source.name(index)))
            {
                Key::Latin(key) if !key.contains(needle) => return false,
                Key::Unicode(key) if !key.unchecked_ref::<Text>().contains_text(word) => {
                    return false
                }
                _ => {}
            }
        }
        // Inspect large answers only for matching prompts in the code filter.
        filter != CODE || *self.code.get_or_insert_with(|| source.code(index))
    }
}

#[wasm_bindgen]
pub struct OutlineIndex {
    source: Source,
    count: u32,
    entries: Vec<Entry>,
    query: JsString,
    filter: u8,
    matches: Vec<u32>,
    scanned: u32,
}

#[wasm_bindgen]
impl OutlineIndex {
    #[wasm_bindgen(constructor)]
    pub fn new(source: JsValue, count: u32) -> Self {
        Self {
            source: source.unchecked_into(),
            count,
            entries: Vec::new(),
            query: "".into(),
            filter: 0,
            matches: Vec::new(),
            scanned: 0,
        }
    }

    // Return indices plus one lookahead result. The host only renders the
    // requested page. A plain page never needs to read a turn over Wasm.
    pub fn find(&mut self, query: JsString, filter: u8, limit: u32) -> Vec<u32> {
        let count = self.count;
        let page = limit.saturating_add(1).min(count);
        let needle = String::from(&query);
        if filter == 0 && needle.is_empty() {
            return (count - page..count).rev().collect();
        }
        let refined = (self.filter == 0 || self.filter == filter)
            && query.unchecked_ref::<Text>().prefixed(&self.query);
        if !refined {
            self.scanned = 0;
            self.matches.clear();
        } else if self.query != query || self.filter != filter {
            self.matches.retain(|&i| {
                self.entries[i as usize].qualifies(
                    &self.source,
                    count - 1 - i,
                    filter,
                    &query,
                    &needle,
                )
            })
        }
        self.query = query;
        self.filter = filter;
        while self.matches.len() < page as usize && self.scanned < count {
            let at = self.scanned as usize;
            if at == self.entries.len() {
                self.entries.push(Entry::default())
            }
            if self.entries[at].qualifies(
                &self.source,
                count - 1 - self.scanned,
                filter,
                &self.query,
                &needle,
            ) {
                self.matches.push(self.scanned)
            }
            self.scanned += 1;
        }
        self.matches
            .iter()
            .take(page as usize)
            .map(|&i| count - 1 - i)
            .collect()
    }
}
