//! Library projection, independent of the database transport. Only immutable
//! strings may be shared across a cache hit and the mutable library view.
use super::*;
use js_sys::Map;
const MAX_SIZE: u64 = 4 * 1024 * 1024;
const MAX_ENTRIES: u32 = 4096;

// Direct property access avoids transferring a string key through Reflect
// for every field of every turn. Keep text and attachments on the JS side.
macro_rules! fields {
    ($($key:ident: $get:ident, $set:ident;)*) => {
        #[wasm_bindgen]
        extern "C" {
            type Record;
            $(
                #[wasm_bindgen(method, getter = $key)]
                fn $get(this:&Record)->JsValue;
                #[wasm_bindgen(method, setter = $key)]
                fn $set(this:&Record, value:&JsValue);
            )*
            #[wasm_bindgen(method, getter)]
            fn version(this:&Record)->JsValue;
            #[wasm_bindgen(method, getter)]
            fn label(this:&Record)->JsValue;
            #[wasm_bindgen(method, getter)]
            fn entry(this:&Record)->JsValue;
            #[wasm_bindgen(method, getter)]
            fn size(this:&Record)->JsValue;
        }
    };
}
fields! {
    id: id, set_id;
    name: name, set_name;
    folder: folder, set_folder;
    updated: updated, set_updated;
    temporary: temporary, set_temporary;
    branch: branch, set_branch;
    starred: starred, set_starred;
    organizedAt: organized_at, set_organized_at;
    autoTitle: auto_title, set_auto_title;
    turns: turns, set_turns;
    prompt: prompt, set_prompt;
    answer: answer, set_answer;
    favoritePrompt: favorite_prompt, set_favorite_prompt;
    favoriteAnswer: favorite_answer, set_favorite_answer;
    text: text, set_text;
    files: files, set_files;
}

fn blank() -> Record {
    Object::new().unchecked_into()
}

fn message<const MEASURE: bool>(source: &Record, size: &mut u64) -> Record {
    let out = blank();
    let text = source.text();
    out.set_text(&text);
    if MEASURE {
        *size += text_len(&text) as u64;
    }
    let files = source.files();
    if Array::is_array(&files) {
        let names = Array::new();
        for file in files.unchecked_into::<Array>().iter() {
            let name = file.unchecked_ref::<Record>().name();
            if MEASURE {
                *size += 40 + text_len(&name) as u64;
            }
            let listed = blank();
            listed.set_name(&name);
            names.push(&listed);
        }
        out.set_files(&names);
    } else {
        out.set_files(&JsValue::UNDEFINED);
    }
    out
}

fn project<const MEASURE: bool>(chat: &Record) -> (Record, u64) {
    let out = blank();
    let name = chat.name();
    let title = chat.auto_title();
    let organized = chat.organized_at();
    let branch = chat.branch();
    out.set_id(&chat.id());
    out.set_name(&name);
    if organized.is_truthy() {
        out.set_organized_at(&organized)
    }
    if title.is_truthy() {
        out.set_auto_title(&title)
    }
    out.set_folder(&chat.folder());
    out.set_updated(&chat.updated());
    out.set_temporary(&chat.temporary());
    if branch.is_truthy() {
        out.set_branch(&assign(&branch))
    } else {
        out.set_branch(&branch)
    }
    out.set_starred(&chat.starred());
    let mut size = 0;
    if MEASURE {
        size = 256
            + text_len(&name) as u64
            + text_len(&title) as u64
            + text_len(&get(&branch, "kind")) as u64;
    }
    let source = chat.turns().unchecked_into::<Array>();
    let turns = Array::new_with_length(source.length());
    for (index, turn) in source.iter().enumerate() {
        let turn = turn.unchecked_ref::<Record>();
        if MEASURE {
            size += 160;
        }
        let item = blank();
        item.set_prompt(&message::<MEASURE>(
            turn.prompt().unchecked_ref(),
            &mut size,
        ));
        item.set_answer(&message::<MEASURE>(
            turn.answer().unchecked_ref(),
            &mut size,
        ));
        item.set_favorite_prompt(&turn.favorite_prompt());
        item.set_favorite_answer(&turn.favorite_answer());
        turns.set(index as u32, item.into());
    }
    out.set_turns(&turns);
    (out, size)
}

/// One reader per readonly transaction. A JS handle owns the requests, while
/// Rust owns ordering, projections, the cache budget and revision guards.
#[wasm_bindgen]
pub struct CatalogReader {
    rows: Map,
    previous: Map,
    keys: Array,
    cursor: u32,
    next: Map,
    versions: Map,
    entries: Array,
    remaining: u64,
}

#[wasm_bindgen]
impl CatalogReader {
    #[wasm_bindgen(constructor)]
    pub fn new(rows: Array, keys: Array, previous: Map) -> Self {
        let index = Map::new();
        for row in rows.iter() {
            index.set(&row.unchecked_ref::<Record>().id(), &row);
        }
        Self {
            rows: index,
            previous,
            keys,
            cursor: 0,
            next: Map::new(),
            versions: Map::new(),
            entries: Array::new(),
            remaining: MAX_SIZE,
        }
    }
    pub fn parallelism(&self) -> u32 {
        4
    }
    /// Consume all hits until a database read is needed. -1 ends this lane.
    pub fn request(&mut self) -> i32 {
        while self.cursor < self.keys.length() {
            let at = self.cursor;
            self.cursor += 1;
            let id = self.keys.get(at);
            let row = self.rows.get(&id);
            if nullish(&row) {
                return at as i32;
            }
            let row = row.unchecked_ref::<Record>();
            let version = row.version();
            let hit = self.previous.get(&id);
            if !version.is_truthy() || nullish(&hit) {
                return at as i32;
            }
            let cached = hit.unchecked_ref::<Record>();
            if cached.version() != version {
                return at as i32;
            }
            let entry = cached.entry().unchecked_into::<Record>();
            let size = cached.size().as_f64().unwrap_or(f64::INFINITY) as u64;
            self.accept(at, row, version, entry, size, Some(hit))
        }
        -1
    }
    pub fn receive(&mut self, at: u32, chat: JsValue) {
        let (entry, size) = project::<true>(chat.unchecked_ref());
        let row = self.rows.get(&entry.id());
        if nullish(&row) {
            self.entries.set(at, entry.into());
            return;
        }
        let row = row.unchecked_ref::<Record>();
        self.accept(at, row, row.version(), entry, size, None)
    }
    pub fn finish(self) -> JsValue {
        obj(&[
            ("entries", self.entries.into()),
            ("next", self.next.into()),
            ("versions", self.versions.into()),
        ])
    }
}
impl CatalogReader {
    fn accept(
        &mut self,
        at: u32,
        row: &Record,
        version: JsValue,
        mut entry: Record,
        size: u64,
        cached: Option<JsValue>,
    ) {
        let id = row.id();
        self.versions.set(
            &id,
            &if nullish(&version) {
                "legacy".into()
            } else {
                version.clone()
            },
        );
        let keep = version.is_truthy() && self.next.size() < MAX_ENTRIES && size <= self.remaining;
        let isolate = keep || cached.is_some();
        if keep {
            let record = cached.unwrap_or_else(|| {
                obj(&[
                    ("version", version),
                    ("entry", JsValue::from(&entry)),
                    ("size", (size as f64).into()),
                ])
            });
            self.next.set(&id, &record);
            self.remaining -= size;
        }
        if isolate {
            entry = project::<false>(&entry).0
        }
        let label = row.label();
        if entry.turns().unchecked_ref::<Array>().length() == 0 {
            put(&entry, "draftTitle", label)
        } else if !entry.name().is_truthy() && label.is_truthy() {
            entry.set_auto_title(&label)
        }
        entry.set_updated(&row.updated());
        self.entries.set(at, entry.into());
    }
}

#[wasm_bindgen]
pub fn sorted_history(rows: &Array) -> Array {
    recent_first(rows)
}
