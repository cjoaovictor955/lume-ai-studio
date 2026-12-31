//! Sidebar projections and draft recovery policy. IndexedDB transactions,
//! tab storage and their completion callbacks stay in the browser.
use super::*;
use crate::versions::VersionGroups;
use crate::workspace::{resume_draft, resume_parts};
use js_sys::{Map, WeakMap};

#[cfg(test)]
mod tests {
    use super::may_use_delta;

    #[test]
    fn queued_delta_requires_the_exact_committed_predecessor() {
        assert!(may_use_delta(Some(&"v2"), &"v2", false));
        assert!(!may_use_delta(Some(&"v2"), &"v1", false));
    }

    #[test]
    fn interrupted_editor_rewrites_until_a_queued_retry_commits() {
        assert!(may_use_delta(None, &"v1", false));
        assert!(!may_use_delta(None, &"v1", true));
        assert!(may_use_delta(Some(&"v2"), &"v2", true));
    }
}

// Direct field reads on full scans of the small history index. Preserve
// absent flags on older records.
#[wasm_bindgen]
extern "C" {
    type RecentRow;
    #[wasm_bindgen(method, getter = draftVisible)]
    fn visible(this: &RecentRow) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn draft(this: &RecentRow) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn pending(this: &RecentRow) -> JsValue;
}

#[wasm_bindgen]
pub fn shows_draft(row: &JsValue) -> JsValue {
    let recent = row.unchecked_ref::<RecentRow>();
    let visible = recent.visible();
    if !nullish(&visible) {
        return visible;
    }
    let draft = recent.draft();
    if draft.is_truthy() {
        (!get(row, "configuredOnly").is_truthy()).into()
    } else {
        draft
    }
}

#[wasm_bindgen]
pub fn draft_batches(rows: &Array) -> Array {
    let legacy: Vec<_> = rows
        .iter()
        .filter(|row| {
            let item = row.unchecked_ref::<RecentRow>();
            (item.draft().is_truthy() || item.pending().is_truthy())
                && item.visible().is_undefined()
        })
        .collect();
    legacy
        .chunks(12)
        .map(|batch| batch.iter().collect::<Array>())
        .collect()
}

#[wasm_bindgen]
pub fn needs_draft_indicator(row: &JsValue, current: &JsValue) -> bool {
    if !current.is_truthy() || get(current, "version") != get(row, "version") {
        return false;
    }
    let visible = get(current, "draftVisible");
    if visible.is_undefined() {
        return true;
    }
    put(row, "draftVisible", visible);
    false
}

fn sidebar_label(
    groups: &VersionGroups,
    snapshot: &Array,
    head: u32,
    metadata: u32,
    placeholder: &Function,
) -> Result<u32, JsValue> {
    let original = groups.sidebar_original(head);
    if head == metadata && original.is_none() {
        return Ok(head);
    }
    let row = snapshot.get(head);
    let meta = snapshot.get(metadata);
    let label = get(&meta, "label");
    let source = if nullish(&label) { head } else { metadata };
    if get(&row, "named").as_bool() != Some(false) {
        return Ok(source);
    }
    let is_placeholder = |label: &JsValue| {
        placeholder
            .call1(&JsValue::UNDEFINED, label)
            .map(|v| v.is_truthy())
    };
    if let Some(index) = original
        .filter(|_| !get(&meta, "organizedAt").is_truthy() && get(&row, "thread").is_truthy())
    {
        let base = snapshot.get(index);
        // A draft-only original has no opening. Never reuse its unsent text.
        if get(&base, "opening").is_truthy()
            && get(&base, "named").as_bool() == Some(false)
            && !get(&base, "thread").is_truthy()
            && !is_placeholder(&get(&base, "label"))?
        {
            return Ok(index);
        }
    }
    // A starred greeting can share its star without replacing a later topic.
    if source != head
        && get(&meta, "named").as_bool() == Some(false)
        && get(&row, "opening").is_truthy()
        && is_placeholder(&label)?
    {
        return Ok(head);
    }
    Ok(source)
}

// Expand the graph's triples to [head, metadata, branch, label source].
// Return one numeric plan so JS can reuse unchanged objects by index.
#[wasm_bindgen]
pub fn sidebar_plan(
    groups: &VersionGroups,
    snapshot: &Array,
    active: &JsValue,
    placeholder: &Function,
    order: Option<Vec<u32>>,
) -> Result<Vec<u32>, JsValue> {
    let indices = order.unwrap_or_else(|| groups.sidebar_indices(active));
    let (triples, remainder) = indices.as_chunks::<3>();
    if !remainder.is_empty() {
        return Err(js_sys::RangeError::new("Invalid array length").into());
    }
    let mut plan = Vec::with_capacity(triples.len() * 4);
    for &[head, meta, branch] in triples {
        let label = sidebar_label(groups, snapshot, head, meta, placeholder)?;
        plan.extend([head, meta, branch, label]);
    }
    Ok(plan)
}

// Select by object identity and multiplicity. A new file with the same name
// or size must never cause the old attachment to be silently restored.
fn retained_parts(before: &JsValue, current: &JsValue) -> JsValue {
    let citation = get(current, "citation");
    let same_quote = citation == get(before, "citation");
    let files = arr(current, "files");
    let old = if before.is_truthy() {
        arr(before, "files")
    } else {
        Array::new()
    };
    if before.is_truthy()
        && same_quote
        && (old == files || (old.length() == 0 && files.length() == 0))
    {
        return JsValue::NULL;
    }
    let wanted = Map::new();
    let count = |file: &JsValue| wanted.get(file).as_f64().unwrap_or_default();
    for file in files.iter() {
        wanted.set(&file, &(count(&file) + 1.).into());
    }
    let keep = Array::new();
    for (i, file) in old.iter().enumerate() {
        let left = count(&file);
        if left > 0. {
            keep.push(&JsValue::from(i as u32));
            wanted.set(&file, &(left - 1.).into());
        }
    }
    let quote = citation.is_truthy() && same_quote;
    let review = keep.length() != files.length() || (citation.is_truthy() && !quote);
    obj(&[
        ("count", old.length().into()),
        ("keep", keep.into()),
        ("quote", quote.into()),
        ("review", review.into()),
    ])
}

fn draft_parts(state: &JsValue) -> JsValue {
    copy_fields(state, &["files", "citation"])
}

#[derive(Clone)]
enum DraftBase {
    Live(JsValue),
    Indexed {
        parts: JsValue,
        ids: WeakMap<JsValue, JsValue>,
    },
}

impl DraftBase {
    // A failed branch can outlive the editor. Preserve each committed position
    // and the identity of the array without retaining the attachment bodies.
    fn release_files(&mut self) {
        let Self::Live(parts) = self else { return };
        if !parts.is_truthy() {
            return;
        }
        let files = arr(parts, "files");
        if files.length() == 0 {
            return;
        }
        let ids: WeakMap<JsValue, JsValue> = WeakMap::new_typed();
        ids.set(&files, &JsValue::TRUE);
        let positions = Array::new();
        for file in files.iter() {
            let mut id = ids.get(&file);
            if id.is_undefined() {
                id = positions.length().into();
                if file.is_object() {
                    ids.set(&file, &id);
                }
            }
            positions.push(&id);
        }
        *self = Self::Indexed {
            parts: obj(&[
                ("files", positions.into()),
                ("citation", get(parts, "citation")),
            ]),
            ids,
        };
    }

    fn retained(&self, state: &JsValue) -> JsValue {
        match self {
            Self::Live(parts) => retained_parts(parts, state),
            Self::Indexed { parts, ids } => {
                let files = arr(state, "files");
                let positions = if ids.get(&files) == JsValue::TRUE {
                    arr(parts, "files")
                } else {
                    files.iter().map(|file| ids.get(&file)).collect::<Array>()
                };
                let current = obj(&[
                    ("files", positions.into()),
                    ("citation", get(state, "citation")),
                ]);
                retained_parts(parts, &current)
            }
        }
    }
}

struct WriteQueue {
    id: JsValue,
    base: DraftBase,
    entries: Map,
    last: Option<JsValue>,
    interrupted: bool,
}

struct Retry {
    version: JsValue,
    queue: WriteQueue,
}

#[wasm_bindgen]
pub struct DraftWrite {
    id: JsValue,
    version: JsValue,
    expected: Option<JsValue>,
    retry: bool,
}

// A previous save may abort before its rejection handler runs. The delta
// is safe only when its exact predecessor committed in the editor.
fn may_use_delta<T: PartialEq>(expected: Option<&T>, committed: &T, retry: bool) -> bool {
    expected.map_or(!retry, |value| value == committed)
}

#[wasm_bindgen]
pub struct DraftWrites {
    versions: Map,
    // Only chats with in-flight editor transactions are present.
    saving: Vec<WriteQueue>,
    // Saving another branch cannot confirm or replace a failed predecessor.
    retries: Vec<Retry>,
}

impl DraftWrites {
    fn interrupted(&self, id: &JsValue) -> Option<&WriteQueue> {
        let retry = self.retries.iter().find(|retry| retry.queue.id == *id)?;
        (retry.version == self.versions.get(id)).then_some(&retry.queue)
    }
}

#[wasm_bindgen]
impl DraftWrites {
    #[wasm_bindgen(constructor)]
    pub fn new(versions: Map) -> Self {
        Self {
            versions,
            saving: Vec::new(),
            retries: Vec::new(),
        }
    }

    pub fn forget(&mut self, id: &JsValue) {
        self.retries.retain(|retry| retry.queue.id != *id);
    }

    pub fn begin(
        &mut self,
        id: JsValue,
        version: JsValue,
        state: &JsValue,
        previous: &JsValue,
    ) -> DraftWrite {
        let retry = self.interrupted(&id);
        let retrying = retry.is_some();
        let index = match self.saving.iter().position(|queue| queue.id == id) {
            Some(index) => index,
            None => {
                let base = match retry {
                    Some(queue) => queue.base.clone(),
                    None if previous.is_truthy() => DraftBase::Live(draft_parts(previous)),
                    None => DraftBase::Live(JsValue::UNDEFINED),
                };
                self.saving.push(WriteQueue {
                    id: id.clone(),
                    base,
                    entries: Map::new(),
                    last: None,
                    interrupted: false,
                });
                self.saving.len() - 1
            }
        };
        let queue = &mut self.saving[index];
        let expected = queue.last.replace(version.clone());
        queue.interrupted = false;
        queue.entries.set(&version, &draft_parts(state));
        DraftWrite {
            id,
            version,
            expected,
            retry: retrying,
        }
    }

    pub fn confirmed(&self, write: &DraftWrite) -> bool {
        may_use_delta(
            write.expected.as_ref(),
            &self.versions.get(&write.id),
            write.retry,
        )
    }

    pub fn commit(&mut self, write: &DraftWrite, listed: &Map) {
        listed.delete(&write.id);
        self.versions.set(&write.id, &write.version);
        if let Some(queue) = self.saving.iter_mut().find(|q| q.id == write.id) {
            queue.base = DraftBase::Live(queue.entries.get(&write.version));
        }
        self.forget(&write.id);
    }

    pub fn interrupt(&mut self, write: &DraftWrite) {
        if let Some(queue) = self.saving.iter_mut().find(|q| q.id == write.id) {
            if queue.last.as_ref() == Some(&write.version) {
                queue.interrupted = true;
            }
        }
    }

    pub fn finish(&mut self, write: DraftWrite) {
        let Some(index) = self.saving.iter().position(|q| q.id == write.id) else {
            return;
        };
        let queue = &self.saving[index];
        queue.entries.delete(&write.version);
        if queue.entries.size() != 0 {
            return;
        }
        let mut queue = self.saving.swap_remove(index);
        self.forget(&write.id);
        if queue.interrupted {
            queue.base.release_files();
            self.retries.push(Retry {
                version: self.versions.get(&write.id),
                queue,
            });
        }
    }

    // Only on page exit. Store revision IDs and a selection plan, never the
    // attachments, citation text, settings or conversation body.
    pub fn reload_record(&self, state: &JsValue) -> JsValue {
        let chat = get(state, "chat");
        let id = get(&chat, "id");
        let Some(queue) = self
            .saving
            .iter()
            .find(|q| q.id == id)
            .or_else(|| self.interrupted(&id))
        else {
            return JsValue::UNDEFINED;
        };
        if get(&chat, "temporary").is_truthy()
            || get(state, "pending").is_truthy()
            || get(state, "edit").is_truthy()
        {
            return JsValue::UNDEFINED;
        }
        let base = self.versions.get(&id);
        let turns = arr(&chat, "turns").length();
        let fresh = nullish(&base) && turns == 0 && !get(&chat, "branch").is_truthy();
        if nullish(&base) && !fresh {
            return JsValue::UNDEFINED;
        }
        let versions = Array::new();
        let parts = Array::new();
        let revision = if fresh { JsValue::NULL } else { base };
        versions.push(&revision);
        let first = queue.base.retained(state);
        let mut changed = !first.is_null();
        parts.push(&first);
        queue.entries.for_each(&mut |before, version| {
            versions.push(&version);
            let plan = retained_parts(&before, state);
            changed |= !plan.is_null();
            parts.push(&plan);
        });
        obj(&[
            ("id", id),
            ("text", get(state, "text")),
            ("versions", versions.into()),
            ("turns", turns.into()),
            ("fresh", fresh.into()),
            (
                "parts",
                if changed {
                    parts.into()
                } else {
                    JsValue::UNDEFINED
                },
            ),
        ])
    }
}

#[wasm_bindgen]
pub fn take_draft(
    record: &JsValue,
    legacy: bool,
    id: &JsValue,
    state: &JsValue,
    version: &JsValue,
) -> JsValue {
    if !id.is_truthy() || version == "removed" {
        return JsValue::UNDEFINED;
    }
    // The first format had neither attachment decisions nor blank revisions.
    if legacy
        && (!state.is_truthy()
            || !version.is_truthy()
            || arr(state, "files").length() > 0
            || get(state, "citation").is_truthy())
    {
        return JsValue::UNDEFINED;
    }
    let draft = resume_draft(record, id, state, version);
    if draft.is_undefined() {
        return JsValue::UNDEFINED;
    }
    obj(&[
        ("restoredDraft", draft),
        ("restoredParts", resume_parts(record, state, version)),
    ])
}

#[wasm_bindgen]
pub fn can_discard_blank(
    id: &JsValue,
    draft: &JsValue,
    original: &JsValue,
    versions: &Map,
) -> bool {
    get(draft, "blank").is_truthy() && *original == versions.get(id)
}
