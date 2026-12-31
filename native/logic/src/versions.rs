//! History snapshots are immutable JS objects. Only IDs and coordinates are
//! indexed. In particular no turn, attachment or draft is serialized by Rust.
use crate::{assign, err, get, obj, put};
use js_sys::{Array, Function, JsString, Map, Number};
use wasm_bindgen::prelude::*;

mod edits;
mod navigation;
pub(crate) mod search;
mod tree;

fn or(value: JsValue, fallback: impl FnOnce() -> JsValue) -> JsValue {
    if value.is_null() || value.is_undefined() {
        fallback()
    } else {
        value
    }
}

// Structural getters compile to a direct field read. Avoid constructing a
// property key at every bridge crossing in the graph and search loops.
macro_rules! fields {
    ($($name:ident),+) => {
        #[wasm_bindgen]
        extern "C" {
            type Record;
            $(
                #[wasm_bindgen(method, structural, getter)]
                fn $name(this: &Record) -> JsValue;
            )+
            #[wasm_bindgen(method, structural, js_name = localeCompare)]
            fn compare_id(this:&Record, other:&JsValue) -> i32;
        }
    };
}
fields!(id, branch, manual, turns, parent, at, change, fresh, created);

fn record(value: &JsValue) -> &Record {
    value.unchecked_ref()
}

thread_local! {
    static PROMPT: JsValue = "prompt".into();
    static ANSWER: JsValue = "answer".into();
}

fn is_answer(side: &JsValue) -> bool {
    ANSWER.with(|v| v == side)
}

fn copy_keys(out: &JsValue, source: &JsValue, keys: &[&str]) {
    for key in keys {
        put(out, key, get(source, key))
    }
}

fn automatic(branch: &JsValue) -> bool {
    branch.is_truthy()
        && !or(record(branch).manual(), || {
            matches!(
                get(branch, "kind").as_string().as_deref(),
                Some("Ramo" | "Branch" | "Rama")
            )
            .into()
        })
        .is_truthy()
}

#[wasm_bindgen]
pub fn automatic_version(chat: &JsValue) -> bool {
    automatic(&record(chat).branch())
}

struct Coordinates {
    parent: JsValue,
    at: JsValue,
    index: JsValue,
    side: JsValue,
    turn: JsValue,
}

fn coordinates(chat: &JsValue, branch: &JsValue) -> Option<Coordinates> {
    if !branch.is_truthy() || record(branch).manual().is_truthy() {
        return None;
    }
    let parent = record(branch).parent();
    let at = record(branch).at();
    if !parent.is_string()
        || parent == record(chat).id()
        || !Number::is_safe_integer(&at)
        || at.as_f64().is_none_or(|n| n < 0.)
    {
        return None;
    }
    // Old snapshots recorded the action as a localized label only.
    let change = record(branch).change();
    let side = or(change.clone(), || {
        match get(branch, "kind").as_string().as_deref() {
            Some("Pergunta editada" | "Edited question" | "Pregunta editada") => "prompt".into(),
            Some(
                "Nova resposta" | "New response" | "Nueva respuesta" | "Trecho regenerado"
                | "Resposta editada",
            ) => "answer".into(),
            _ => JsValue::UNDEFINED,
        }
    });
    if !is_answer(&side) && !PROMPT.with(|v| v == &side) {
        return None;
    }
    let turns = record(chat).turns();
    let index = if record(branch).fresh().is_truthy()
        || (!change.is_truthy()
            && side == "prompt"
            && at.as_f64() >= get(&turns, "length").as_f64())
    {
        0.into()
    } else {
        at.clone()
    };
    let turn = js_sys::Reflect::get(&turns, &index).unwrap_throw();
    if !turn.is_truthy() {
        return None;
    }
    Some(Coordinates {
        parent,
        at,
        index,
        side,
        turn,
    })
}

#[wasm_bindgen]
pub fn version_link(chat: &JsValue) -> JsValue {
    let branch = record(chat).branch();
    let Some(Coordinates {
        parent,
        at,
        index,
        side,
        turn,
    }) = coordinates(chat, &branch)
    else {
        return JsValue::NULL;
    };
    let created = or(record(&branch).created(), || {
        or(get(&get(&turn, "answer"), "finishedAt"), || {
            get(chat, "updated")
        })
    });
    obj(&[
        ("parent", parent),
        ("at", at),
        ("index", index),
        ("side", side),
        ("created", created),
    ])
}

// Intern IDs without translating JS strings to UTF-8. This also keeps distinct
// any legacy IDs containing unpaired UTF-16 code units.
#[derive(Default)]
struct Ids {
    slots: Map,
    values: Vec<JsValue>,
}
impl Ids {
    fn find(&self, id: &JsValue) -> Option<usize> {
        self.slots.get(id).as_f64().map(|i| i as usize)
    }
    fn intern(&mut self, id: JsValue) -> usize {
        if let Some(i) = self.find(&id) {
            return i;
        }
        let i = self.values.len();
        self.slots.set(&id, &i.into());
        self.values.push(id);
        i
    }
}

// history/versions.ts sends either eight cells per group row or just the
// first four for organization. Full trees use [id, parent, root, organized].
// Slot zero means absent. Timestamps and turns keep JavaScript precision.
const ID: usize = 0;
const THREAD: usize = 1;
const FLAGS: usize = 2;
const ORGANIZED: usize = 3;
const UPDATED: usize = 4;
const PARENT: usize = 5;
const ROOT: usize = 6;
const AT: usize = 7;
const LEGACY: usize = 1;
const MANUAL: usize = 2;
const AUTOMATIC: usize = 4;
const PROMPT_CHANGE: usize = 8;
const ANSWER_CHANGE: usize = 16;
const FRESH: usize = 32;
const FIRST_TURN: usize = 64;
const CURRENT_TURN: usize = 128;
const SUMMARY: usize = 256;
const AUTO_SUMMARY: usize = 512;
const LINK: usize = 1024;
const DRAFT: usize = 2048;
const BRANCH: usize = 4096;
const STARRED: usize = 8192;
const NONE: usize = usize::MAX;

struct Rows<'a> {
    list: &'a Array,
    data: &'a [f64],
    slots: usize,
    width: usize,
}
impl Rows<'_> {
    fn cell(&self, i: usize, column: usize) -> f64 {
        self.data[self.width * i + column]
    }
    fn slot(&self, i: usize, column: usize) -> usize {
        self.cell(i, column) as usize
    }
    fn automatic(&self, i: usize) -> bool {
        let flags = self.slot(i, FLAGS);
        flags & (AUTOMATIC | AUTO_SUMMARY) != 0
            || (flags & LEGACY != 0 && automatic_version(&self.list.get(i as u32)))
    }
    fn incomplete(&self, i: usize) -> bool {
        let flags = self.slot(i, FLAGS);
        if flags & SUMMARY != 0 {
            return flags & AUTO_SUMMARY != 0 && flags & LINK == 0;
        }
        if flags == 0 || flags & MANUAL != 0 {
            return false;
        }
        // Legacy records may have a localized label instead of a side.
        if flags & LEGACY != 0 || flags & (PROMPT_CHANGE | ANSWER_CHANGE) == 0 {
            let row = self.list.get(i as u32);
            let branch = record(&row).branch();
            return automatic(&branch) && coordinates(&row, &branch).is_none();
        }
        let parent = self.slot(i, PARENT);
        let turn = if flags & FRESH != 0 {
            FIRST_TURN
        } else {
            CURRENT_TURN
        };
        parent == 0
            || parent == self.slot(i, ID)
            || flags & turn == 0
            || navigation::slot(self.cell(i, AT), false).is_none()
    }
}

struct Ownership {
    owners: Vec<usize>,
    by_id: Vec<usize>,
    duplicates: bool,
}

impl Rows<'_> {
    fn ownership(&self, order: impl Iterator<Item = usize>) -> Ownership {
        // Ownership is neither ancestry nor transitive. The last row
        // determines the owner even for a duplicated legacy ID.
        let n = self.slots + 1;
        let mut owners: Vec<_> = (0..n).collect();
        let mut by_id = vec![NONE; n];
        let mut duplicates = false;
        for i in order {
            let id = self.slot(i, ID);
            let thread = self.slot(i, THREAD);
            owners[id] = if thread != 0 && self.automatic(i) {
                thread
            } else {
                id
            };
            duplicates |= by_id[id] != NONE;
            by_id[id] = i;
        }
        Ownership {
            owners,
            by_id,
            duplicates,
        }
    }

    fn prefer_metadata(&self, at: usize, source: &mut usize) {
        let date = self.cell(at, ORGANIZED);
        if date > 0. && (*source == NONE || date > self.cell(*source, ORGANIZED)) {
            *source = at;
        }
    }
}

struct Group {
    head: usize,
    metadata: usize,
    multiple: bool,
    draft: bool,
}

struct Groups {
    owners: Vec<usize>,
    by_id: Vec<usize>,
    groups: Vec<Group>,
    visible: Vec<u32>,
    duplicates: bool,
}
impl Groups {
    fn group(&self, id: usize) -> &Group {
        &self.groups[self.owners[id]]
    }
    fn build(rows: &Rows, order: impl Iterator<Item = usize> + Clone, active: usize) -> Self {
        let Ownership {
            owners,
            by_id,
            duplicates,
        } = rows.ownership(order.clone());
        let n = owners.len();
        let mut groups: Vec<_> = (0..n)
            .map(|_| Group {
                head: NONE,
                metadata: NONE,
                multiple: false,
                draft: false,
            })
            .collect();
        for i in order.clone() {
            let id = rows.slot(i, ID);
            let group = &mut groups[owners[id]];
            rows.prefer_metadata(i, &mut group.metadata);
            group.draft |= rows.slot(i, FLAGS) & DRAFT != 0;
            let old = group.head;
            if old != NONE {
                group.multiple = true;
                if id != active {
                    if rows.slot(old, ID) == active {
                        continue;
                    }
                    let missing = rows.incomplete(old);
                    let candidate = rows.incomplete(i);
                    let replace = if missing != candidate {
                        missing
                    } else {
                        rows.cell(i, UPDATED) > rows.cell(old, UPDATED)
                    };
                    if !replace {
                        continue;
                    }
                }
            }
            group.head = i;
        }
        let mut visible = Vec::new();
        for i in order {
            let id = rows.slot(i, ID);
            let head = groups[owners[id]].head;
            if i == head
                || (duplicates
                    && id == rows.slot(head, ID)
                    && rows.list.get(i as u32) == rows.list.get(head as u32))
            {
                visible.push(i as u32);
            }
        }
        Self {
            owners,
            by_id,
            groups,
            visible,
            duplicates,
        }
    }
}

#[wasm_bindgen]
pub struct VersionGroups {
    slots: Map,
    rows: Array,
    graph: Groups,
    summaries: Vec<(u32, u16)>,
    components: navigation::Components,
    pinned: std::cell::OnceCell<Vec<u32>>,
}

impl VersionGroups {
    pub(crate) fn unique_row(&self, id: &JsValue) -> Option<JsValue> {
        // Legacy snapshots can repeat an ID. The restore policy takes the
        // first occurrence whereas by_id records the last one.
        (!self.graph.duplicates).then(|| self.row(self.graph.by_id[self.find(id)]))
    }

    pub(crate) fn first_id(&self) -> JsValue {
        self.graph
            .visible
            .first()
            .map_or(JsValue::UNDEFINED, |&i| record(&self.rows.get(i)).id())
    }
    fn find(&self, id: &JsValue) -> usize {
        // The shared dictionary can acquire new labels after this snapshot.
        let slot = self.slots.get(id).as_f64().unwrap_or_default() as usize;
        if slot < self.graph.owners.len() {
            slot
        } else {
            0
        }
    }
    fn group(&self, id: &JsValue) -> &Group {
        self.graph.group(self.find(id))
    }
    // Reuse the immutable snapshot's flags and ID slots. Ordinary rows
    // never need a JS lookup to rule out inheriting an original's title.
    pub(crate) fn sidebar_original(&self, index: u32) -> Option<u32> {
        let &(slot, flags) = self.summaries.get(index as usize)?;
        let required = AUTO_SUMMARY | LINK;
        if flags as usize & required != required {
            return None;
        }
        let base = self.graph.by_id[self.graph.owners[slot as usize]];
        (base != NONE).then_some(base as u32)
    }
    fn sidebar_row(&self, i: usize) -> ([u32; 3], bool) {
        let owner = self.graph.owners[self.summaries[i].0 as usize];
        let shared = self.graph.groups[owner].metadata;
        let meta = if shared == NONE { i } else { shared };
        let base = self.graph.by_id[owner];
        let branch = base != NONE && self.summaries[base].1 as usize & BRANCH != 0;
        let starred = self.summaries[meta].1 as usize & STARRED != 0;
        ([i as u32, meta as u32, u32::from(branch)], starred)
    }
    // Both lists are in source order. Keep only the pinned subset in
    // addition to visible, and only for snapshots used by the sidebar.
    fn pins(&self) -> &[u32] {
        self.pinned.get_or_init(|| {
            self.graph
                .visible
                .iter()
                .copied()
                .filter(|&i| self.sidebar_row(i as usize).1)
                .collect()
        })
    }
    fn rank(&self, index: usize, starred: bool) -> u32 {
        let pins = self.pins();
        let preceding = pins.partition_point(|&i| i < index as u32);
        if starred {
            preceding as u32
        } else {
            let all = self.graph.visible.partition_point(|&i| i < index as u32);
            (pins.len() + all - preceding) as u32
        }
    }
    fn row(&self, i: usize) -> JsValue {
        if i == NONE {
            JsValue::UNDEFINED
        } else {
            self.rows.get(i as u32)
        }
    }
}

#[wasm_bindgen]
impl VersionGroups {
    // A first row outside any thread owns its title and can move only
    // between the start of the favorites and the start of ordinary rows.
    // Navigation ignores links without a thread. Reject ambiguous legacy IDs.
    pub fn sidebar_patch(&self, next: &JsValue, active: &JsValue) -> Option<Vec<u32>> {
        let &(first, flags) = self.summaries.first()?;
        let organized = get(next, "organizedAt");
        if self.graph.duplicates
            || flags as usize & SUMMARY == 0
            || self.graph.group(first as usize).multiple
            || get(&self.rows.get(0), "thread").is_truthy()
            || get(next, "thread").is_truthy()
            || get(next, "branch").as_bool().is_none()
            || (!crate::nullish(&organized) && organized.as_f64().is_none())
            || self.find(&get(next, "id")) != first as usize
        {
            return None;
        }
        let mut others = self.pins().len() as u32 - u32::from(flags as usize & STARRED != 0);
        let id = self.find(active);
        let selected = self.graph.by_id[id];
        let head = self.graph.group(id).head;
        if selected != NONE && selected != head {
            others -= u32::from(self.sidebar_row(head).1);
            others += u32::from(self.sidebar_row(selected).1);
        }
        let from = if flags as usize & STARRED != 0 {
            0
        } else {
            others
        };
        let to = if get(next, "starred").is_truthy() {
            0
        } else {
            others
        };
        let organized = organized.as_f64().is_some_and(|n| n > 0.);
        Some(vec![from, to, u32::from(organized)])
    }

    // Stable for the life of this snapshot, even across edits from a missing parent.
    pub fn navigation_group(&self, active: &JsValue) -> u32 {
        self.components.label(self.find(active))
    }

    // Selecting an older revision changes only one row. Rank it in the
    // same favorite-first order as sidebar_indices, excluding its old head.
    // Duplicated legacy IDs can replace several rows, so use the full view.
    pub fn sidebar_move(&self, active: &JsValue) -> Option<Vec<u32>> {
        let id = self.find(active);
        let next = self.graph.by_id[id];
        let old = self.graph.group(id).head;
        if next == NONE || next == old {
            return None;
        }
        if self.graph.duplicates || old == NONE {
            return Some(Vec::new());
        }
        let (_, was_starred) = self.sidebar_row(old);
        let ([index, meta, branch], starred) = self.sidebar_row(next);
        let from = self.rank(old, was_starred);
        let to = self.rank(next, starred) - u32::from((!was_starred, old) < (!starred, next));
        Some(vec![from, to, index, meta, branch])
    }

    // No text, attachments or titles cross the Wasm boundary.
    pub fn navigation_rows(&self, active: &JsValue) -> Vec<u32> {
        self.components.rows(self.find(active), &self.summaries)
    }

    // With duplicated legacy IDs the last occurrence wins on selection,
    // even when the previously displayed row had the same ID.
    pub fn selection_changes_head(&self, active: &JsValue) -> bool {
        let id = self.find(active);
        let index = self.graph.by_id[id];
        index != NONE && self.graph.group(id).head != index
    }

    // The order depends on the selected snapshot and the favorite flag
    // belongs to the most recently organized snapshot, not necessarily the
    // selected one. Return triples of indices, never message text.
    pub fn sidebar_indices(&self, active: &JsValue) -> Vec<u32> {
        let selected = self.find(active);
        let override_row = self.graph.by_id[selected];
        let mut pinned = Vec::new();
        let mut rest = Vec::with_capacity(3 * self.graph.visible.len());
        for (i, &(id, _)) in self.summaries.iter().enumerate() {
            let owner = self.graph.owners[id as usize];
            let group = &self.graph.groups[owner];
            let head = if override_row != NONE && self.graph.owners[selected] == owner {
                override_row
            } else {
                group.head
            };
            if i != head
                && !(self.graph.duplicates
                    && id == self.summaries[head].0
                    && self.rows.get(i as u32) == self.rows.get(head as u32))
            {
                continue;
            }
            let (row, starred) = self.sidebar_row(i);
            let out = if starred { &mut pinned } else { &mut rest };
            out.extend(row);
        }
        if override_row == NONE && !self.graph.duplicates {
            self.pinned
                .get_or_init(|| pinned.as_chunks::<3>().0.iter().map(|row| row[0]).collect());
        }
        if pinned.is_empty() {
            return rest;
        }
        pinned.append(&mut rest);
        pinned
    }
    pub fn visible_indices(&self) -> Vec<u32> {
        self.graph.visible.clone()
    }
    pub fn head(&self, id: &JsValue) -> JsValue {
        self.row(self.group(id).head)
    }
    pub fn metadata(&self, id: &JsValue) -> JsValue {
        self.row(self.group(id).metadata)
    }
    pub fn base(&self, id: &JsValue) -> JsValue {
        self.row(self.graph.by_id[self.graph.owners[self.find(id)]])
    }
    pub fn multiple(&self, id: &JsValue) -> bool {
        self.group(id).multiple
    }
    pub fn has_draft(&self, id: &JsValue) -> bool {
        self.group(id).draft
    }
}

#[wasm_bindgen]
pub fn version_groups(list: Array, slots: Map, data: &[f64], active: &JsValue) -> VersionGroups {
    let rows = Rows {
        list: &list,
        data,
        width: 8,
        slots: slots.size() as usize,
    };
    let selected = slots.get(active).as_f64().unwrap_or_default() as usize;
    let graph = Groups::build(&rows, 0..list.length() as usize, selected);
    let mut components = navigation::Components::default();
    let summaries = (0..list.length() as usize)
        .map(|i| {
            let id = rows.slot(i, ID);
            let flags = rows.slot(i, FLAGS);
            if flags & LINK != 0 && rows.slot(i, PARENT) != 0 {
                components.join(rows.slots, id, rows.slot(i, PARENT));
            }
            (id as u32, flags as u16)
        })
        .collect();
    components.finish();
    VersionGroups {
        rows: list,
        slots,
        graph,
        summaries,
        components,
        pinned: std::cell::OnceCell::new(),
    }
}

#[wasm_bindgen]
pub fn history_projection(list: &Array, slots: usize, data: &[f64]) -> Vec<u32> {
    let rows = Rows {
        list,
        data,
        slots,
        width: 4,
    };
    let range = 0..list.length() as usize;
    if !range
        .clone()
        .any(|i| rows.cell(i, ORGANIZED) > 0. || rows.slot(i, THREAD) != 0)
    {
        return Vec::new();
    }
    // The listing needs one source index per owner, not a full navigation
    // group. Resolve duplicate IDs before choosing the newest metadata.
    let graph = rows.ownership(range.clone());
    let mut selected = vec![NONE; slots + 1];
    for i in range.clone() {
        if rows.cell(i, ORGANIZED) > 0. {
            let owner = graph.owners[rows.slot(i, ID)];
            rows.prefer_metadata(i, &mut selected[owner]);
        }
    }
    let mut sources = Vec::new();
    for i in range {
        let owner = graph.owners[rows.slot(i, ID)];
        let mut meta = selected[owner];
        // Unorganized revisions may have been saved with independent titles.
        // Only the original within this thread can supply a fallback topic.
        if meta == NONE && !graph.duplicates && graph.owners[owner] == owner {
            meta = graph.by_id[owner];
        }
        if meta != NONE && meta != i {
            // Decide inheritance while both records are hot. Do not allocate
            // an intermediate list of all candidate pairs for the sidebar.
            if let Some(action) = crate::history_view::projection(
                rows.cell(i, FLAGS) as u32,
                rows.cell(meta, FLAGS) as u32,
                rows.cell(meta, ORGANIZED),
            ) {
                sources.extend([i as u32, meta as u32, action as u32]);
            }
        }
    }
    sources
}

#[wasm_bindgen]
pub fn folder_path(folders: &Array, mut id: JsValue) -> Array {
    let path = Array::new();
    while id.is_truthy() && path.length() < folders.length() {
        let Some(folder) = folders.iter().find(|f| get(f, "id") == id) else {
            break;
        };
        if path.includes(&folder, 0) {
            break;
        }
        path.unshift(&folder);
        id = get(&folder, "parent");
    }
    path
}
