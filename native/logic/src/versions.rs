//! History snapshots are immutable JS objects. Only IDs and coordinates are
//! indexed. In particular no turn, attachment or draft is serialized by Rust.
use crate::{assign, err, get, obj, put};
use js_sys::{Array, Function, JsString, Map, Number};
use wasm_bindgen::prelude::*;

mod edits;
mod navigation;
mod search;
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
            #[wasm_bindgen(method, structural, getter, js_name = organizedAt)]
            fn organized_at(this: &Record) -> JsValue;
            #[wasm_bindgen(method, structural, getter, js_name = autoTitle)]
            fn auto_title(this: &Record) -> JsValue;
            #[wasm_bindgen(method, structural, setter = autoTitle)]
            fn set_auto_title(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter = organizedAt)]
            fn set_organized_at(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_name(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_starred(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_folder(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_parent(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_chat(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_branch(this: &Record, value: &JsValue);
            #[wasm_bindgen(method, structural, setter)]
            fn set_level(this: &Record, level: usize);
            #[wasm_bindgen(method, structural, setter)]
            fn set_rails(this: &Record, value: &Array);
            #[wasm_bindgen(method, structural, js_name = localeCompare)]
            fn compare_id(this:&Record, other:&JsValue) -> i32;
        }
    };
}
fields!(
    id, branch, thread, automatic, updated, draft, manual, turns, parent, at, change, fresh, link,
    root, index, side, created, name, starred, folder
);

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

#[derive(Default)]
struct Group {
    head: Option<usize>,
    head_missing: Option<bool>,
    metadata: Option<usize>,
    multiple: bool,
    draft: bool,
}

struct Row {
    value: JsValue,
    id: usize,
    organized: f64,
}
#[wasm_bindgen]
pub struct VersionGroups {
    ids: Ids,
    rows: Vec<Row>,
    owners: Vec<usize>,
    by_id: Vec<Option<usize>>,
    groups: Vec<Group>,
}

fn incomplete(row: &JsValue) -> bool {
    let branch = record(row).branch();
    if branch.as_bool().is_some() {
        record(row).automatic().is_truthy() && !record(row).link().is_truthy()
    } else {
        automatic(&branch) && coordinates(row, &branch).is_none()
    }
}

fn organized(row: &JsValue) -> f64 {
    record(row).organized_at().as_f64().unwrap_or(0.)
}

impl VersionGroups {
    fn build(list: &Array, active: &JsValue, metadata_only: bool) -> Self {
        let mut ids = Ids::default();
        let mut rows = Vec::with_capacity(list.length() as usize);
        let mut owners = Vec::new();
        // A branch parent determines the tree, never version membership.
        // Only explicit thread IDs collapse otherwise independent snapshots.
        for value in list.iter() {
            let id = ids.intern(record(&value).id());
            let branch = record(&value).branch();
            let thread = if branch.as_bool().is_some() {
                if record(&value).automatic().is_truthy() {
                    record(&value).thread()
                } else {
                    JsValue::UNDEFINED
                }
            } else {
                let thread = if branch.is_truthy() {
                    record(&branch).thread()
                } else {
                    JsValue::UNDEFINED
                };
                if thread.is_truthy() && automatic(&branch) {
                    thread
                } else {
                    JsValue::UNDEFINED
                }
            };
            let owner = if thread.is_string() && thread.is_truthy() {
                ids.intern(thread)
            } else {
                id
            };
            owners.extend(owners.len()..ids.values.len());
            owners[id] = owner;
            rows.push(Row {
                id,
                organized: organized(&value),
                value,
            });
        }
        let mut groups: Vec<Group> = (0..owners.len()).map(|_| Group::default()).collect();
        let mut by_id = vec![None; owners.len()];
        let active = ids.find(active);
        for (i, row) in rows.iter().enumerate() {
            let group = &mut groups[owners[row.id]];
            if row.organized > group.metadata.map_or(0., |m| rows[m].organized) {
                group.metadata = Some(i);
            }
            if metadata_only {
                continue;
            }
            by_id[row.id] = Some(i);
            group.draft |= record(&row.value).draft().is_truthy();
            if let Some(previous) = group.head {
                group.multiple = true;
                let old = &rows[previous];
                if Some(row.id) != active {
                    if Some(old.id) == active {
                        continue;
                    }
                    let missing = *group
                        .head_missing
                        .get_or_insert_with(|| incomplete(&old.value));
                    let candidate_missing = incomplete(&row.value);
                    let replace = if missing != candidate_missing {
                        missing
                    } else {
                        record(&row.value).updated().as_f64()
                            > record(&old.value).updated().as_f64()
                    };
                    if !replace {
                        continue;
                    }
                    group.head_missing = Some(candidate_missing);
                }
            }
            group.head = Some(i);
        }
        Self {
            ids,
            rows,
            owners,
            by_id,
            groups,
        }
    }
    fn group(&self, id: &JsValue) -> Option<&Group> {
        self.ids.find(id).map(|i| &self.groups[self.owners[i]])
    }
    fn row(&self, index: Option<usize>) -> JsValue {
        index.map_or(JsValue::UNDEFINED, |i| self.rows[i].value.clone())
    }
}

#[wasm_bindgen]
impl VersionGroups {
    pub fn visible(&self) -> Array {
        let out = Array::new();
        for row in &self.rows {
            if self.groups[self.owners[row.id]]
                .head
                .is_some_and(|i| self.rows[i].value == row.value)
            {
                out.push(&row.value);
            }
        }
        out
    }
    pub fn head(&self, id: &JsValue) -> JsValue {
        self.row(self.group(id).and_then(|g| g.head))
    }
    pub fn metadata(&self, id: &JsValue) -> JsValue {
        self.row(self.group(id).and_then(|g| g.metadata))
    }
    pub fn base(&self, id: &JsValue) -> JsValue {
        self.row(self.ids.find(id).and_then(|i| self.by_id[self.owners[i]]))
    }
    pub fn multiple(&self, id: &JsValue) -> bool {
        self.group(id).is_some_and(|g| g.multiple)
    }
    pub fn has_draft(&self, id: &JsValue) -> bool {
        self.group(id).is_some_and(|g| g.draft)
    }
}

#[wasm_bindgen]
pub fn version_groups(list: &JsValue, active: &JsValue) -> VersionGroups {
    VersionGroups::build(list.unchecked_ref(), active, false)
}

#[wasm_bindgen]
pub fn organized_history(list: &Array) -> Array {
    if !list.iter().any(|row| organized(&row) > 0.) {
        return list.slice_from(0);
    }
    let groups = VersionGroups::build(list, &JsValue::UNDEFINED, true);
    let out = Array::new();
    for row in &groups.rows {
        let source = groups.groups[groups.owners[row.id]].metadata;
        let value = &row.value;
        if let Some(i) = source.filter(|&i| groups.rows[i].value != *value) {
            let meta = record(&groups.rows[i].value);
            let updated = assign(value);
            let target = record(&updated);
            target.set_name(&meta.name());
            target.set_starred(&meta.starred());
            target.set_folder(&meta.folder());
            target.set_organized_at(&meta.organized_at());
            target.set_auto_title(&or(meta.auto_title(), || record(value).auto_title()));
            out.push(&updated);
        } else {
            out.push(value);
        }
    }
    out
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
