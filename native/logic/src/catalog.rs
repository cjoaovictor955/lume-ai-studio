//! Library projection, independent of the database transport. Only immutable
//! strings may be shared across a cache hit and the mutable library view.
use super::*;
use js_sys::Map;
const MAX_SIZE: u64 = 4 * 1024 * 1024;
const MAX_ENTRIES: u32 = 4096;

// Keys arrive in IndexedDB order. Only combine adjacent small records so
// getAll cannot accidentally include an older chat or a large attachment.
// Zero denotes a continuation, never a request for an unbounded page.
const PAGE_LIMIT: usize = 8;

#[wasm_bindgen]
pub fn catalog_pages(small: &[u8]) -> Vec<u8> {
    let mut pages = vec![0; small.len()];
    let mut start = 0;
    while start < small.len() {
        let count = small[start..]
            .iter()
            .take(PAGE_LIMIT)
            .take_while(|&&flag| flag == 1)
            .count()
            .max(1);
        pages[start] = count as u8;
        start += count;
    }
    pages
}

#[test]
fn pages_cover_every_key_once_and_isolate_unknown_sizes() {
    for mask in 0..4096 {
        let flags: [u8; 12] = std::array::from_fn(|i| ((mask >> i) & 1) as u8);
        let pages = catalog_pages(&flags);
        let mut i = 0;
        while i < flags.len() {
            let n = pages[i] as usize;
            assert!((1..=PAGE_LIMIT).contains(&n));
            assert!(n == 1 || flags[i..i + n].iter().all(|&v| v == 1));
            assert!(pages[i + 1..i + n].iter().all(|&v| v == 0));
            i += n;
        }
        assert_eq!(i, flags.len());
    }
    assert!(catalog_pages(&[]).is_empty());
    assert_eq!(catalog_pages(&[1, 1, 2, 1, 0]), [2, 0, 1, 1, 1]);
    assert_eq!(catalog_pages(&[1; 9]), [8, 0, 0, 0, 0, 0, 0, 0, 1]);
}

// Direct property access avoids transferring a string key through Reflect
// for every field of every cache record.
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
            fn label(this:&Record)->JsValue;
            #[wasm_bindgen(method, getter)]
            fn units(this:&Record)->f64;
            #[wasm_bindgen(method, getter = fileCount)]
            fn file_count(this:&Record)->f64;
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
    version: version, set_version;
    size: size, set_size;
    entry: entry, set_entry;
}

fn blank() -> Record {
    Object::new().unchecked_into()
}

fn project(chat: &Record, project_turns: &Function) -> Result<(Record, u64), JsValue> {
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
    let mut size = 256
        + text_len(&name) as u64
        + text_len(&title) as u64
        + text_len(&get(&branch, "kind")) as u64;
    // Project all turns in one host call. The host reports UTF-16 units and
    // attachment counts, keeping the budget independent of the JS transport.
    let projection = project_turns.call1(&JsValue::UNDEFINED, &chat.turns())?;
    let projection = projection.unchecked_ref::<Record>();
    let turns = projection.turns();
    size += 160 * turns.unchecked_ref::<Array>().length() as u64
        + projection.units() as u64
        + 40 * projection.file_count() as u64;
    out.set_turns(&turns);
    Ok((out, size))
}

#[wasm_bindgen]
pub enum CatalogLabel {
    Keep,
    Draft,
    Auto,
}

fn label_for(has_turns: bool, named: bool, labeled: bool) -> CatalogLabel {
    if !has_turns {
        CatalogLabel::Draft
    } else if !named && labeled {
        CatalogLabel::Auto
    } else {
        CatalogLabel::Keep
    }
}

/// A complete hit keeps the same cache, so no new data can consume its budget.
/// Batch the JS identity comparisons instead of reading each field over Wasm.
#[wasm_bindgen]
pub fn catalog_hits(facts: &[u8]) -> Option<Vec<u8>> {
    let (rows, rest) = facts.as_chunks::<6>();
    if !rest.is_empty() || rows.len() > MAX_ENTRIES as usize {
        return None;
    }
    let mut labels = Vec::with_capacity(rows.len());
    for &[same_key, versioned, same_version, turns, name, label] in rows {
        if same_key == 0 || versioned == 0 || same_version == 0 {
            return None;
        }
        labels.push(label_for(turns != 0, name != 0, label != 0) as u8);
    }
    Some(labels)
}

/// One reader per readonly transaction. A JS handle owns the requests, while
/// Rust owns ordering, projections, the cache budget and revision guards.
#[wasm_bindgen]
pub struct CatalogReader {
    rows: Array,
    by_id: Option<Map>,
    copy: Function,
    project_turns: Function,
    previous: Map,
    keys: Array,
    cursor: u32,
    next: Map,
    versions: Map,
    entries: Array,
    remaining: u64,
    failure: Option<JsValue>,
}

#[wasm_bindgen]
impl CatalogReader {
    #[wasm_bindgen(constructor)]
    pub fn new(
        rows: Array,
        keys: Array,
        previous: Map,
        copy: Function,
        project_turns: Function,
    ) -> Self {
        let entries = Array::new_with_length(keys.length());
        Self {
            rows,
            by_id: None,
            copy,
            project_turns,
            previous,
            keys,
            cursor: 0,
            next: Map::new(),
            versions: Map::new(),
            entries,
            remaining: MAX_SIZE,
            failure: None,
        }
    }
    pub fn parallelism(&self) -> u32 {
        4
    }
    /// Consume all hits until a database read is needed. -1 ends this lane.
    pub fn request(&mut self) -> Result<i32, JsValue> {
        if let Some(error) = &self.failure {
            return Err(error.clone());
        }
        while self.cursor < self.keys.length() {
            let at = self.cursor;
            self.cursor += 1;
            if self.previous.size() == 0 {
                return Ok(at as i32);
            }
            let id = self.keys.get(at);
            let row = self.row(at, &id);
            if nullish(&row) {
                return Ok(at as i32);
            }
            let row = row.unchecked_ref::<Record>();
            let version = row.version();
            let hit = self.previous.get(&id);
            if !version.is_truthy() || nullish(&hit) {
                return Ok(at as i32);
            }
            let cached = hit.unchecked_ref::<Record>();
            if cached.version() != version {
                return Ok(at as i32);
            }
            let entry = cached.entry().unchecked_into::<Record>();
            let size = cached.size().as_f64().unwrap_or(f64::INFINITY) as u64;
            self.accept(at, row, version, entry, size, Some(hit))?;
        }
        Ok(-1)
    }
    pub fn receive(&mut self, at: u32, chat: JsValue) -> Result<(), JsValue> {
        if let Some(error) = &self.failure {
            return Err(error.clone());
        }
        let (entry, size) = project(chat.unchecked_ref(), &self.project_turns)
            .inspect_err(|error| self.failure = Some(error.clone()))?;
        let row = self.row(at, &entry.id());
        if nullish(&row) {
            self.entries.set(at, entry.into());
            return Ok(());
        }
        let row = row.unchecked_ref::<Record>();
        self.accept(at, row, row.version(), entry, size, None)
    }
    pub fn finish(self) -> Result<JsValue, JsValue> {
        // A failed callback may have interrupted one lane after others
        // completed. Never expose a partial cache, even to a direct caller.
        if let Some(error) = self.failure {
            return Err(error);
        }
        Ok(obj(&[
            ("entries", self.entries.into()),
            ("next", self.next.into()),
            ("versions", self.versions.into()),
        ]))
    }
}
impl CatalogReader {
    // Both stores have primary key "id" and both requests use key order.
    // Missing rows and orphaned index entries can offset even equal-size lists.
    fn row(&mut self, at: u32, id: &JsValue) -> JsValue {
        if let Some(index) = &self.by_id {
            return index.get(id);
        }
        let row = self.rows.get(at);
        if !nullish(&row) && row.unchecked_ref::<Record>().id() == *id {
            return row;
        }
        let index = Map::new();
        for row in self.rows.iter() {
            index.set(&row.unchecked_ref::<Record>().id(), &row);
        }
        let found = index.get(id);
        self.by_id = Some(index);
        found
    }

    fn accept(
        &mut self,
        at: u32,
        row: &Record,
        version: JsValue,
        mut entry: Record,
        size: u64,
        cached: Option<JsValue>,
    ) -> Result<(), JsValue> {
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
                let record = blank();
                record.set_version(&version);
                record.set_entry(&entry);
                record.set_size(&(size as f64).into());
                record.into()
            });
            self.next.set(&id, &record);
            self.remaining -= size;
        }
        if isolate {
            // Only the sanitized projection reaches this copy primitive.
            entry = self
                .copy
                .call1(&JsValue::UNDEFINED, &entry)
                .inspect_err(|error| self.failure = Some(error.clone()))?
                .unchecked_into()
        }
        let label = row.label();
        match label_for(
            entry.turns().unchecked_ref::<Array>().length() != 0,
            entry.name().is_truthy(),
            label.is_truthy(),
        ) {
            CatalogLabel::Keep => {}
            CatalogLabel::Draft => put(&entry, "draftTitle", label),
            CatalogLabel::Auto => entry.set_auto_title(&label),
        }
        entry.set_updated(&row.updated());
        self.entries.set(at, entry.into());
        Ok(())
    }
}

#[wasm_bindgen]
pub fn sorted_history(rows: &Array) -> Array {
    recent_first(rows)
}
