//! History policy. These functions run synchronously inside the caller's
//! IndexedDB transaction. No await is allowed between revision check and write.
use super::*;
use crate::versions::{automatic_version, version_link, VersionGroups};
use js_sys::{JsString, Map, RegExp};

thread_local! {
    static SECRET: RegExp = RegExp::new(r"(?:sk-|gsk_)\S{12,}", "gi");
    static WHITESPACE: RegExp = RegExp::new(r"\s+", "g");
    static VISIBLE: RegExp = RegExp::new(r"[^\s\p{Cc}\p{Default_Ignorable_Code_Point}]", "u");
    // The local writer, organizer and Drive merge issue fresh UUIDv4 tokens.
    // Old and imported rows can have non-unique placeholders instead.
    static COMMITTED_REVISION: RegExp = RegExp::new(
        r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", "");
}

#[wasm_bindgen]
pub fn opening_text(text: &JsString) -> JsString {
    const LIMIT: u32 = 80;
    // A match starting at the final visible unit can need four prefix
    // units plus twelve non-spaces. If any match is possible, mask the full
    // input first: replacing a token can bring more tokens into view.
    const PROBE: u32 = LIMIT - 1 + 4 + 12;
    let trimmed = text.trim();
    let mut excerpt = SECRET.with(|pattern| {
        if trimmed.length() > PROBE && trimmed.slice(0, PROBE).search(pattern) < 0 {
            trimmed.slice(0, LIMIT)
        } else {
            trimmed.replace_by_pattern(pattern, "•••").slice(0, LIMIT)
        }
    });
    if text.length() > 4096 {
        // V8 can retain the entire prompt behind a short slice. Rebuild
        // just the preview from UTF-16 units, including any lone surrogate.
        excerpt = excerpt.split("").join("");
    }
    WHITESPACE.with(|pattern| excerpt.replace_by_pattern(pattern, " "))
}

fn flag(x: &JsValue, k: &str) -> bool {
    get(x, k).is_truthy()
}
fn present(x: &JsValue, k: &str) -> bool {
    !get(x, k).is_undefined()
}
fn any(x: &JsValue, k: &str) -> bool {
    let list = get(x, k);
    Array::is_array(&list) && list.unchecked_into::<Array>().length() > 0
}
fn field_or(x: &JsValue, k: &str, fallback: JsValue) -> JsValue {
    let v = get(x, k);
    if nullish(&v) {
        fallback
    } else {
        v
    }
}
fn branch_fields(row: &JsValue, chat: &JsValue) {
    let branch = get(chat, "branch");
    put(row, "parent", get(&branch, "parent"));
    put(row, "thread", field_or(&branch, "thread", JsValue::NULL));
    put(row, "automatic", automatic_version(chat));
    put(row, "link", version_link(chat));
}

// The pencil describes the composer. Keep the separate storage flag for
// recovery, including partial replies, whitespace and private settings.
#[wasm_bindgen]
pub fn draft_visible(state: &JsValue, attached: bool) -> bool {
    attached
        || ["text", "citation"].iter().any(|key| {
            let value = get(state, key);
            value.is_string()
                && VISIBLE.with(|pattern| value.unchecked_ref::<JsString>().search(pattern) >= 0)
        })
}

#[wasm_bindgen]
pub fn summarize_snapshot(state: &JsValue, host: &JsValue) -> Result<JsValue, JsValue> {
    let chat = get(state, "chat");
    let settings = get(&chat, "settings");
    let has_turns = any(&chat, "turns");
    let configured = !has_turns && (flag(&settings, "system") || flag(&settings, "vcs"));
    let attached = any(state, "files");
    let composed =
        flag(state, "text") || flag(state, "citation") || attached || flag(state, "partial");
    let draft = configured || composed;
    let branch = flag(&chat, "branch");
    let expenses = any(&chat, "expenses");
    if flag(&chat, "temporary") || !(draft || branch || expenses || has_turns) {
        return Ok(JsValue::UNDEFINED);
    }
    let row = copy_fields(&chat, &["id", "updated"]);
    if flag(&chat, "organizedAt") {
        put(&row, "organizedAt", get(&chat, "organizedAt"))
    }
    if flag(&chat, "starred") {
        put(&row, "starred", true)
    }
    put(&row, "pending", get(state, "pending"));
    put(&row, "branch", branch);
    if branch {
        branch_fields(&row, &chat);
    }
    put(&row, "draft", draft);
    if draft || flag(state, "pending") {
        put(&row, "draftVisible", draft_visible(state, attached));
    }
    // An empty chat with a system prompt also needs local draft storage.
    // Do not present it as an unsent message in the sidebar.
    if configured && !composed {
        put(&row, "configuredOnly", true);
    }
    put(&row, "opening", call(host, "opening", &[&chat])?);
    put(&row, "topicVersion", 2);
    put(&row, "named", flag(&chat, "name"));
    let label = if has_turns || flag(&chat, "name") {
        call(host, "title", &[&chat])?
    } else {
        let excerpt: JsValue = field_or(state, "text", "".into())
            .unchecked_into::<JsString>()
            .slice(0, 80)
            .trim()
            .into();
        let first = get(&get(state, "files"), "0");
        let vcs = get(&settings, "vcs");
        if excerpt.is_truthy() {
            excerpt
        } else if flag(&first, "name") {
            get(&first, "name")
        } else if expenses {
            get(host, "expenses")
        } else if configured && flag(&vcs, "name") {
            get(&vcs, "name")
        } else if configured {
            get(host, "system")
        } else {
            get(host, "draft")
        }
    };
    put(&row, "label", label);
    Ok(row)
}

#[wasm_bindgen]
pub enum RecentChange {
    Same,
    DraftLabel,
    Rebuild,
}

// A draft's first 80 characters supply its provisional title. Changes to
// that title alone cannot move, group or pin a row. User organization and
// version links must still invalidate the entire projection.
#[wasm_bindgen]
pub fn recent_change(first: &JsValue, next: &JsValue) -> RecentChange {
    if nullish(first) || nullish(next) {
        return RecentChange::Rebuild;
    }
    for key in [
        "id",
        "updated",
        "organizedAt",
        "named",
        "starred",
        "draft",
        "draftVisible",
        "configuredOnly",
        "pending",
        "branch",
        "thread",
        "automatic",
        "parent",
        "opening",
    ] {
        if get(first, key) != get(next, key) {
            return RecentChange::Rebuild;
        }
    }
    let old_link = get(first, "link");
    let link = get(next, "link");
    if old_link != link
        && (old_link.is_truthy() != link.is_truthy()
            || ["parent", "at", "index", "side", "created"]
                .iter()
                .any(|k| get(&old_link, k) != get(&link, k)))
    {
        return RecentChange::Rebuild;
    }
    if get(first, "label") == get(next, "label") {
        return RecentChange::Same;
    }
    if flag(next, "draft")
        && !flag(next, "branch")
        && !flag(next, "thread")
        && !flag(next, "organizedAt")
        && !link.is_truthy()
    {
        return RecentChange::DraftLabel;
    }
    RecentChange::Rebuild
}

#[wasm_bindgen]
pub fn start_id(recent: &Array, pointer: &JsValue, groups: &VersionGroups) -> JsValue {
    if nullish(pointer) {
        return groups.first_id();
    }
    let row = groups.unique_row(pointer).unwrap_or_else(|| {
        recent
            .iter()
            .find(|r| get(r, "id") == *pointer)
            .unwrap_or(JsValue::UNDEFINED)
    });
    if flag(&row, "thread") && !flag(&row, "link") && !flag(&row, "draft") {
        return get(&groups.head(pointer), "id");
    }
    pointer.clone()
}

// Only automatic revisions with an original thread need the legacy title
// check. Share the bounded preview budget and leave existing labels intact.
fn needs_preview(row: &JsValue) -> bool {
    get(row, "topicVersion") != 2
        || (flag(row, "automatic") && flag(row, "thread") && !present(row, "named"))
}

#[wasm_bindgen]
pub fn backfill_batches(rows: &Array) -> Array {
    let mut incomplete = Vec::new();
    let mut previews = Vec::new();
    let roots = js_sys::Set::new(&JsValue::UNDEFINED);
    for r in rows.iter() {
        if flag(&r, "automatic") && flag(&r, "thread") {
            roots.add(&get(&r, "thread"));
        }
        if flag(&r, "branch")
            && (!present(&r, "thread")
                || !flag(&r, "parent")
                || !present(&r, "automatic")
                || (flag(&r, "automatic") && !present(&r, "link")))
        {
            incomplete.push(r)
        } else if previews.len() < 40 && needs_preview(&r) {
            previews.push(r)
        }
    }
    // A legacy original can have a manual name without organizedAt. Inspect
    // only referenced roots and share the same bounded preview budget.
    if roots.size() > 0 && previews.len() < 40 {
        for r in rows.iter() {
            if !present(&r, "named")
                && !flag(&r, "branch")
                && !needs_preview(&r)
                && roots.has(&get(&r, "id"))
            {
                previews.push(r);
                if previews.len() == 40 {
                    break;
                }
            }
        }
    }
    incomplete.extend(
        previews
            .into_iter()
            .take(40usize.saturating_sub(incomplete.len())),
    );
    incomplete
        .chunks(12)
        .map(|part| part.iter().collect::<Array>())
        .collect()
}

#[wasm_bindgen]
pub fn need_backfill(row: &JsValue, current: &JsValue) -> bool {
    if nullish(current) {
        return false;
    }
    if !present(current, "named")
        || needs_preview(current)
        || (flag(current, "branch")
            && !(flag(current, "parent")
                && present(current, "thread")
                && present(current, "link")
                && present(current, "automatic")))
    {
        return true;
    }
    for k in ["opening", "topicVersion", "named"] {
        put(row, k, get(current, k))
    }
    if flag(current, "branch") {
        for k in ["parent", "thread", "automatic", "link"] {
            put(row, k, get(current, k))
        }
    }
    false
}
#[wasm_bindgen]
pub fn backfill(
    row: &JsValue,
    current: &JsValue,
    chat: &JsValue,
    host: &JsValue,
) -> Result<bool, JsValue> {
    if nullish(chat) {
        return Ok(false);
    }
    if flag(current, "branch") {
        branch_fields(current, chat)
    }
    put(current, "opening", call(host, "opening", &[chat])?);
    put(current, "topicVersion", 2);
    put(current, "named", flag(chat, "name"));
    need_backfill(row, current);
    Ok(true)
}

fn valid_chat(id: &JsValue, chat: &JsValue) -> bool {
    chat.is_truthy() && get(chat, "id") == *id && !flag(chat, "temporary")
}

// Per workspace, keep at most three raw records reachable only through weak
// handles. A collected transcript is just a cold read. The UI shares immutable
// turns, while ordinary reads, edits and exports always request fresh copies.
#[wasm_bindgen]
#[derive(Default)]
pub struct VisitCache {
    entries: Vec<VisitEntry>,
}

struct VisitEntry {
    id: JsValue,
    version: JsValue,
    body: js_sys::WeakRef<JsValue>,
}

#[wasm_bindgen]
impl VisitCache {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn candidate(&self, id: &JsValue) -> JsValue {
        let Some(entry) = self.entries.iter().find(|entry| entry.id == *id) else {
            return JsValue::UNDEFINED;
        };
        let Some(chat) = entry.body.deref() else {
            return JsValue::UNDEFINED;
        };
        obj(&[("chat", chat), ("version", entry.version.clone())])
    }

    // Called during the same transaction as the draft reads. Only reuse a
    // present conversation with the same primary key and committed revision.
    pub fn reuse(&self, candidate: &JsValue, row: &JsValue, key: &JsValue) -> JsValue {
        let chat = get(candidate, "chat");
        if key.is_string()
            && get(row, "id") == *key
            && valid_chat(key, &chat)
            && get(candidate, "version") == get(row, "version")
        {
            chat
        } else {
            JsValue::UNDEFINED
        }
    }

    pub fn remember(&mut self, id: &JsValue, row: &JsValue, chat: &JsValue) {
        self.entries.retain(|entry| entry.id != *id);
        let version = get(row, "version");
        if !version.is_string()
            || !COMMITTED_REVISION
                .with(|pattern| version.unchecked_ref::<JsString>().search(pattern) == 0)
            || get(row, "id") != *id
            || !valid_chat(id, chat)
            || !any(chat, "turns")
        {
            return;
        }
        if self.entries.len() == 3 {
            self.entries.remove(0);
        }
        self.entries.push(VisitEntry {
            id: id.clone(),
            version,
            body: js_sys::WeakRef::new(chat),
        });
    }
}

#[wasm_bindgen]
pub fn preview_turn(id: &JsValue, index: JsValue, chat: &JsValue) -> JsValue {
    if valid_chat(id, chat) {
        Reflect::get(&get(chat, "turns"), &index).unwrap_throw()
    } else {
        JsValue::UNDEFINED
    }
}
#[wasm_bindgen]
pub fn can_export(id: &JsValue, version: &JsValue, row: &JsValue, chat: &JsValue) -> bool {
    row.is_truthy() && get(row, "version") == *version && valid_chat(id, chat) && any(chat, "turns")
}
#[wasm_bindgen]
pub fn shared_history(chats: &Array) -> Array {
    chats
        .iter()
        .filter(|c| !flag(c, "temporary") && any(c, "turns"))
        .collect()
}
#[wasm_bindgen]
pub fn valid_base(current: &JsValue, expected: &JsValue) -> Result<bool, JsValue> {
    let base = if nullish(current) {
        Object::new().into()
    } else {
        current.clone()
    };
    Ok(js_sys::JSON::stringify(&base)? == js_sys::JSON::stringify(expected)?)
}
#[wasm_bindgen]
pub fn cloud_action(before: &JsValue, current: &JsValue, chat: &JsValue) -> String {
    if before.is_truthy() != current.is_truthy()
        || get(before, "version") != get(current, "version")
    {
        "abort"
    } else if chat.is_truthy() {
        "put"
    } else if flag(before, "draft") || flag(before, "pending") {
        "keep"
    } else {
        "remove"
    }
    .into()
}
#[wasm_bindgen]
pub fn cloud_row(
    chat: &JsValue,
    before: &JsValue,
    version: JsValue,
    host: &JsValue,
) -> Result<JsValue, JsValue> {
    let row = summarize_snapshot(&obj(&[("chat", chat.clone())]), host)?;
    if nullish(&row) {
        return Err(err("Conversa remota inválida."));
    }
    put(&row, "draft", flag(before, "draft"));
    if present(before, "draftVisible") {
        put(&row, "draftVisible", get(before, "draftVisible"));
    }
    if flag(before, "configuredOnly") {
        put(&row, "configuredOnly", true);
    }
    put(&row, "pending", flag(before, "pending"));
    put(&row, "version", version);
    Ok(row)
}

fn revision(row: &JsValue) -> JsValue {
    if nullish(row) {
        JsValue::UNDEFINED
    } else {
        field_or(row, "version", "legacy".into())
    }
}

// A reload can interrupt a queue of guarded IndexedDB writes. Only accept the
// exact revision the editor saw or one of that same tab's unfinished writes.
#[wasm_bindgen]
pub fn resume_draft(record: &JsValue, id: &JsValue, state: &JsValue, version: &JsValue) -> JsValue {
    let text = get(record, "text");
    let expected = get(record, "versions");
    if !id.is_string()
        || !id.is_truthy()
        || get(record, "id") != *id
        || !text.is_string()
        || !Array::is_array(&expected)
        || !expected.unchecked_into::<Array>().includes(version, 0)
    {
        return JsValue::UNDEFINED;
    }
    if nullish(state) {
        // The very first keystroke may not have created a record yet. Never
        // recreate a deleted chat, or transfer its draft to an unrelated chat.
        if version.is_null()
            && get(record, "fresh").as_bool() == Some(true)
            && get(record, "turns") == 0
            && text.is_truthy()
        {
            return text;
        }
    } else if valid_chat(id, &get(state, "chat"))
        && get(record, "turns") == arr(&get(state, "chat"), "turns").length()
        && !flag(state, "pending")
        && !flag(state, "edit")
        && (get(state, "text") != text || recovery_parts(record, version).is_object())
    {
        return text;
    }
    JsValue::UNDEFINED
}

// Each entry describes how the files from that exact committed version
// relate to the editor at page exit. The last revision already matches it.
fn recovery_parts(record: &JsValue, version: &JsValue) -> JsValue {
    if !any(record, "versions") || !any(record, "parts") {
        return JsValue::UNDEFINED;
    }
    let index = arr(record, "versions").index_of(version, 0);
    if index < 0 {
        return JsValue::UNDEFINED;
    }
    arr(record, "parts").get(index as u32)
}

#[wasm_bindgen]
pub fn resume_parts(record: &JsValue, state: &JsValue, version: &JsValue) -> JsValue {
    let plan = recovery_parts(record, version);
    if !plan.is_object() {
        return JsValue::UNDEFINED;
    }
    let files = if any(state, "files") {
        arr(state, "files")
    } else {
        Array::new()
    };
    let selected = Array::new();
    let mut review = flag(&plan, "review");
    if get(&plan, "count") == files.length() && Array::is_array(&get(&plan, "keep")) {
        let keep = arr(&plan, "keep");
        // A removal keeps the items in their initial order. Invalid indices
        // must never turn into a different attachment.
        let mut next = 0;
        for index in keep.iter() {
            let Some(n) = index.as_f64().filter(|&n| {
                n.fract() == 0.0 && n >= f64::from(next) && n < f64::from(files.length())
            }) else {
                selected.set_length(0);
                review = true;
                break;
            };
            selected.push(&files.get(n as u32));
            next = n as u32 + 1;
        }
    } else {
        review = true;
    }
    let quote = if get(&plan, "quote").as_bool() == Some(true) {
        get(state, "citation")
    } else {
        JsValue::UNDEFINED
    };
    obj(&[
        ("files", selected.into()),
        ("citation", quote),
        ("review", review.into()),
    ])
}

#[wasm_bindgen]
pub fn may_write(
    id: &JsValue,
    library: bool,
    current: &JsValue,
    editor: &Map,
    listed: &Map,
) -> bool {
    let expected = if library && listed.has(id) {
        listed.get(id)
    } else {
        editor.get(id)
    };
    revision(current) == expected
}

#[wasm_bindgen]
pub fn restore_snapshot(
    id: &JsValue,
    record: &JsValue,
    versions: &Map,
    host: &JsValue,
) -> Result<JsValue, JsValue> {
    let draft = get(record, "draft");
    let edit = get(record, "edit");
    let chat = field_or(record, "chat", get(&draft, "blank"));
    if !valid_chat(id, &chat) {
        return Ok(JsValue::UNDEFINED);
    }
    let stored = get(&chat, "settings");
    let settings = call(host, "restoreSettings", &[&stored])?;
    if get(&settings, "provider") != get(&stored, "provider") {
        return Err(err("Modelo indisponível."));
    }
    let row = get(record, "row");
    if row.is_truthy() {
        versions.set(id, &revision(&row));
    } else if get(record, "blankVersion").is_string() {
        versions.set(id, &get(record, "blankVersion"));
    } else {
        versions.delete(id);
    }
    let join = |a: &JsValue, b: &JsValue, k: &str| {
        call(
            host,
            "joinDraft",
            &[&field_or(a, k, "".into()), &field_or(b, k, "".into())],
        )
    };
    let partial = join(&draft, &edit, "partial")?;
    put(&chat, "settings", settings);
    let state = obj(&[
        ("chat", chat),
        ("text", join(&edit, &draft, "text")?),
        (
            "pending",
            (flag(&draft, "pending") || edit.is_truthy()).into(),
        ),
        (
            "partial",
            if partial.is_truthy() {
                partial
            } else {
                JsValue::UNDEFINED
            },
        ),
        ("files", field_or(record, "files", Array::new().into())),
    ]);
    if flag(&draft, "citation") {
        put(&state, "citation", get(&draft, "citation"))
    }
    Ok(state)
}

// Prior versions copied a manual name into autoTitle on the first edit.
fn duplicated_name(chat: &JsValue) -> bool {
    flag(chat, "name") && get(chat, "name") == get(chat, "autoTitle") && automatic_version(chat)
}

#[wasm_bindgen]
pub fn library_card(id: &JsValue, row: &JsValue, chat: &JsValue, listed: &Map) -> JsValue {
    if !valid_chat(id, chat) || nullish(row) {
        return JsValue::UNDEFINED;
    }
    listed.set(id, &revision(row));
    let card = copy_fields(
        chat,
        &[
            "id",
            "name",
            "autoTitle",
            "updated",
            "branch",
            "folder",
            "temporary",
            "starred",
        ],
    );
    let turns = arr(chat, "turns").slice(0, 5);
    if duplicated_name(chat) {
        put(&card, "autoTitle", JsValue::UNDEFINED);
    }
    // A manual label must not silently become a generated title on rename.
    if !flag(chat, "name") && !flag(chat, "autoTitle") {
        let key = if turns.length() == 0 {
            "draftTitle"
        } else {
            "autoTitle"
        };
        put(&card, key, get(row, "label"));
    }
    put(&card, "turns", turns);
    card
}

#[wasm_bindgen]
pub fn organize_chat(
    request: &JsValue,
    row: &JsValue,
    chat: &JsValue,
    version: JsValue,
    host: &JsValue,
) -> Result<bool, JsValue> {
    if nullish(row) || !valid_chat(&get(request, "id"), chat) {
        return Ok(false);
    }
    if flag(request, "organizedAt") {
        put(chat, "organizedAt", get(request, "organizedAt"));
        put(row, "organizedAt", get(request, "organizedAt"));
    }
    put(row, "version", version);
    // Compute after applying the name below. The visible metadata may come
    // from another revision, or be a short projection of the original chat.
    put(row, "starred", get(request, "starred"));
    if present(request, "starred") {
        put(chat, "starred", get(request, "starred"))
    }
    let duplicated = duplicated_name(chat) && get(request, "name") != get(chat, "name");
    if duplicated {
        put(chat, "autoTitle", JsValue::UNDEFINED);
    }
    for k in ["folder", "name"] {
        put(chat, k, get(request, k))
    }
    put(row, "named", flag(chat, "name"));
    // Changing a local folder alone must never materialize a preview as
    // synced data. Only a revision may need to inherit its original topic.
    if !duplicated
        && flag(request, "autoTitle")
        && flag(request, "organizedAt")
        && flag(chat, "branch")
        && any(chat, "turns")
        && !flag(request, "name")
    {
        put(chat, "autoTitle", get(request, "autoTitle"));
    }
    let label = if any(chat, "turns") { chat } else { request };
    put(row, "label", call(host, "title", &[label])?);
    Ok(true)
}

#[wasm_bindgen]
pub fn save_id(chat: &JsValue) -> Result<JsValue, JsValue> {
    if flag(chat, "temporary") {
        return Err(err("Conversa temporária."));
    }
    Ok(get(chat, "id"))
}

#[wasm_bindgen]
pub fn save_snapshot(
    state: &JsValue,
    previous: &JsValue,
    version: JsValue,
    host: &JsValue,
    ops: &JsValue,
) -> Result<bool, JsValue> {
    let chat = get(state, "chat");
    if flag(&chat, "temporary") {
        return Err(err("Conversa temporária."));
    }
    let row = summarize_snapshot(state, host)?;
    let branch = get(&chat, "branch");
    let change = get(&branch, "change");
    call(ops, "edit", &[&get(state, "edit")])?;
    if (change == "prompt" || change == "answer") && nullish(previous) {
        call(ops, "recover", &[&get(&branch, "parent")])?;
    }
    let store_chat = || -> Result<JsValue, JsValue> {
        let copy = assign(&chat);
        put(
            &copy,
            "settings",
            call(host, "storedSettings", &[&get(&chat, "settings")])?,
        );
        Ok(copy)
    };
    if nullish(&row) {
        call(ops, "blank", &[&obj(&[("blank", store_chat()?)])])?;
    } else {
        if chat != get(previous, "chat") || nullish(&summarize_snapshot(previous, host)?) {
            call(ops, "chat", &[&store_chat()?])?;
        }
        put(&row, "updated", js_sys::Date::now());
        put(&row, "version", version);
        call(ops, "recent", &[&row])?;
        let draft = if flag(&row, "draft") {
            copy_fields(state, &["text", "pending", "partial", "citation"])
        } else {
            JsValue::UNDEFINED
        };
        call(ops, "draft", &[&draft])?;
    }
    let files = get(state, "files");
    if files != get(previous, "files") {
        call(
            ops,
            "files",
            &[&if any(state, "files") {
                files
            } else {
                JsValue::UNDEFINED
            }],
        )?;
    }
    Ok(row.is_truthy())
}
