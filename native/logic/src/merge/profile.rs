use super::*;

// Only these preferences cross devices. Never include the active session,
// endpoint credentials, local drafts or the vault.
const COLLECTIONS: [&str; 5] = ["prompts.1", "folders.1", "vcs.1", "skills.1", "plugins.1"];
const SINGLE: [&str; 5] = ["theme", "enter", "sidebar.1", "defaults.1", "appearance.1"];

fn invalid() -> JsValue {
    err("Perfil incompatível. Os dados locais foram preservados.")
}

// Keep dynamic identifiers out of the intern table used for fixed fields.
fn row_key(prefix: &str, id: &JsValue) -> Output {
    if !id.is_string() {
        return Err(invalid());
    }
    Ok(JsString::from(prefix).concat(id).into())
}

fn identifier(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn settings_valid(settings: &JsValue, io: &JsValue) -> Result<bool, JsValue> {
    Ok(get(settings, "system").is_string()
        && call(io, "resolveModel", &[&get(settings, "model")])?.is_truthy())
}

fn valid_agent(row: &JsValue, io: &JsValue) -> Result<bool, JsValue> {
    for key in ["automate", "automatic", "retrieve", "deep", "matchesOnly"] {
        let value = get(row, key);
        if !value.is_undefined() && value.as_bool().is_none() {
            return Ok(false);
        }
    }
    let description = get(row, "description");
    if !description.is_undefined() && !description.is_string() {
        return Ok(false);
    }
    for key in ["skills", "plugins", "starters"] {
        let list = get(row, key);
        if !list.is_undefined()
            && (!Array::is_array(&list)
                || !list.unchecked_ref::<Array>().iter().all(|x| x.is_string()))
        {
            return Ok(false);
        }
    }
    let docs = get(row, "docs");
    Ok(settings_valid(&get(row, "settings"), io)?
        && Array::is_array(&docs)
        && docs
            .unchecked_ref::<Array>()
            .iter()
            .all(|d| get(&d, "id").is_string() && get(&d, "name").is_string()))
}

fn valid_row(key: &str, value: &JsValue, io: &JsValue) -> Result<bool, JsValue> {
    if !value.is_string() {
        return Ok(false);
    }
    let Some((group, id)) = key.split_once('/') else {
        return match key {
            "theme" => Ok(value == "light" || value == "dark"),
            "defaults.1" => settings_valid(&parse(value)?, io),
            "appearance.1" => Ok(parse(value)?.is_object()),
            "enter" | "sidebar.1" => Ok(value == "true" || value == "false"),
            _ => Ok(false),
        };
    };
    if !identifier(id) {
        return Ok(false);
    }
    if group == "place" {
        return Ok(value.as_string().is_some_and(|s| identifier(&s)));
    }
    if !COLLECTIONS.contains(&group) {
        return Ok(false);
    }
    let row = parse(value)?;
    if get(&row, "id") != id {
        return Ok(false);
    }
    if group == "prompts.1" {
        // Reuse the prompt editor's schema, including JS whitespace rules.
        let wrapped = JsString::from("[").concat(value).concat(&"]".into());
        call(io, "readPrompts", &[&wrapped])?;
        return Ok(true);
    }
    if !get(&row, "name").is_string() {
        return Ok(false);
    }
    match group {
        "vcs.1" => valid_agent(&row, io),
        "folders.1" => {
            let project = get(&row, "project");
            let parent = get(&row, "parent");
            Ok((project.is_undefined()
                || (get(&project, "vcs").is_string() && get(&project, "notes").is_string()))
                && (parent.is_undefined() || parent.is_string()))
        }
        "skills.1" | "plugins.1" => Ok(get(&row, "text").is_string()),
        _ => Ok(false),
    }
}

#[wasm_bindgen]
pub fn validate_profile(data: JsValue, io: &JsValue) -> Output {
    if !data.is_object() || Array::is_array(&data) {
        return Err(invalid());
    }
    for key in keys(&data).iter() {
        if !valid_row(
            &key.as_string().ok_or_else(invalid)?,
            &lookup(&data, &key)?,
            io,
        )? {
            return Err(invalid());
        }
    }
    Ok(data)
}

fn read(store: &JsValue, group: &str, suffix: &str) -> Output {
    call(store, "getItem", &[&format!("lume.{group}{suffix}").into()])
}

fn write(store: &JsValue, group: &str, suffix: &str, value: &JsValue) -> Result<(), JsValue> {
    call(
        store,
        "setItem",
        &[&format!("lume.{group}{suffix}").into(), value],
    )?;
    Ok(())
}

fn snapshot(store: &JsValue, suffix: &str, chats: &Array, io: &JsValue) -> Output {
    let rows: JsValue = Object::new().into();
    for group in SINGLE {
        let value = read(store, group, suffix)?;
        if !value.is_null() {
            put(&rows, group, value);
        }
    }
    for group in COLLECTIONS {
        let value = read(store, group, suffix)?;
        if value.is_null() {
            continue;
        }
        let items = parse(&value)?.dyn_into::<Array>().map_err(|_| invalid())?;
        for item in items.iter() {
            let key = row_key(&format!("{group}/"), &get(&item, "id"))?;
            insert(&rows, &key, &JSON::stringify(&item)?.into())?;
        }
    }
    for chat in chats.iter() {
        let folder = get(&chat, "folder");
        if folder.is_truthy() && lookup(&rows, &row_key("folders.1/", &folder)?)?.is_truthy() {
            insert(&rows, &row_key("place/", &get(&chat, "id"))?, &folder)?;
        }
    }
    validate_profile(rows, io)
}

// A folder ID may be shared by thousands of placement rows. The key is the
// exact input string, and this map lives only until the end of this plan.
async fn cache_digests(rows: &JsValue, hash: &Function, cache: &Map) -> Result<(), JsValue> {
    let mut pending = Vec::new();
    for key in keys(rows).iter() {
        let value = lookup(rows, &key)?;
        if !cache.has(&value) {
            cache.set(&value, &JsValue::UNDEFINED);
            pending.push(value);
        }
    }
    for batch in pending.chunks(BATCH_ROWS) {
        let digests = hashes(hash, batch).await?;
        for (value, digest) in batch.iter().zip(digests.iter()) {
            cache.set(value, &digest);
        }
    }
    Ok(())
}

fn changed(a: &JsValue, b: &JsValue) -> Result<bool, JsValue> {
    let names = keys(a);
    if names.length() != keys(b).length() {
        return Ok(true);
    }
    for key in names.iter() {
        if lookup(a, &key)? != lookup(b, &key)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn combined(source: &JsValue, dest: &JsValue) -> JsValue {
    // Both objects have already passed the key allowlist.
    let rows = Object::assign(&Object::new(), source.unchecked_ref::<Object>());
    Object::assign(&rows, dest.unchecked_ref::<Object>()).into()
}

fn duplicate(rows: &JsValue, group: &str, value: &JsValue, io: &JsValue) -> Result<bool, JsValue> {
    if !value.is_truthy() || !COLLECTIONS.contains(&group) {
        return Ok(false);
    }
    let copy = parse(value)?;
    if group == "folders.1" {
        if !get(&copy, "project").is_truthy() {
            return Ok(false);
        }
        let name = get(&copy, "name").dyn_into::<JsString>()?;
        put(&copy, "name", name.concat(&" · 2".into()));
    }
    let id = call(io, "uuid", &[])?.as_string().ok_or_else(invalid)?;
    put(&copy, "id", &id);
    insert(
        rows,
        &format!("{group}/{id}").into(),
        &JSON::stringify(&copy)?.into(),
    )?;
    Ok(true)
}

#[wasm_bindgen]
pub async fn profile_plan(
    store: JsValue,
    suffix: String,
    chats: Array,
    remote: JsValue,
    ids: Set,
    io: JsValue,
) -> Output {
    let remote = validate_profile(remote, &io)?;
    let previous = read(&store, "syncBase.1", &suffix)?;
    let base = if previous.is_null() {
        Object::new().into()
    } else {
        parse(&previous)?
    };
    let here = snapshot(&store, &suffix, &chats, &io)?;
    let hash = get(&io, "hash").dyn_into::<Function>()?;
    let digests = Map::new();
    cache_digests(&here, &hash, &digests).await?;
    cache_digests(&remote, &hash, &digests).await?;
    let rows: JsValue = Object::new().into();
    let mut copies = 0;
    for key in keys(&combined(&here, &remote)).iter() {
        let name = key.as_string().ok_or_else(invalid)?;
        let (group, id) = name.split_once('/').unwrap_or((&name, ""));
        if group == "place" && !ids.has(&id.into()) {
            continue;
        }
        let a = lookup(&here, &key)?;
        let b = lookup(&remote, &key)?;
        let original = lookup(&base, &key)?;
        if a == b || digests.get(&b) == original {
            if !a.is_undefined() {
                insert(&rows, &key, &a)?;
            }
        } else if digests.get(&a) == original
            || !a.is_truthy()
            || (!original.is_truthy() && SINGLE.contains(&group))
        {
            if !b.is_undefined() {
                insert(&rows, &key, &b)?;
            }
        } else {
            // Keep both versions of a concurrently edited user-authored row.
            insert(&rows, &key, &a)?;
            if duplicate(&rows, group, &b, &io)? {
                copies += 1;
            }
        }
    }
    let digested: JsValue = Object::new().into();
    let fresh: JsValue = Object::new().into();
    for key in keys(&rows).iter() {
        let value = lookup(&rows, &key)?;
        if key.as_string().is_some_and(|s| s.starts_with("place/"))
            && !lookup(&rows, &row_key("folders.1/", &value)?)?.is_truthy()
        {
            remove(&rows, &key)?;
            continue;
        }
        if digests.has(&value) {
            insert(&digested, &key, &digests.get(&value))?;
        } else {
            insert(&fresh, &key, &value)?;
        }
    }
    cache_digests(&fresh, &hash, &digests).await?;
    for key in keys(&fresh).iter() {
        insert(&digested, &key, &digests.get(&lookup(&fresh, &key)?))?;
    }
    let next = JSON::stringify(&digested)?;
    Ok(obj(&[
        ("upload", changed(&remote, &rows)?.into()),
        ("changed", changed(&here, &rows)?.into()),
        ("rows", rows),
        ("copies", copies.into()),
        ("here", here),
        ("previous", previous),
        ("next", next.into()),
    ]))
}

// Reconstruct collections without mutating the approved snapshot. A missing
// parent is repaired only on sync, never on a plain import.
fn items(rows: &JsValue, group: &str, repair: bool) -> Output {
    let values = Array::new();
    let prefix = format!("{group}/");
    for key in keys(rows).iter() {
        if !key.as_string().is_some_and(|k| k.starts_with(&prefix)) {
            continue;
        }
        let item = parse(&lookup(rows, &key)?)?;
        if repair && group == "folders.1" {
            let parent = get(&item, "parent");
            if parent.is_truthy() && !lookup(rows, &row_key("folders.1/", &parent)?)?.is_truthy() {
                remove(&item, &"parent".into())?;
            }
        }
        values.push(&item);
    }
    Ok(JSON::stringify(&values)?.into())
}

#[wasm_bindgen]
pub fn verify_profile(
    store: &JsValue,
    suffix: &str,
    chats: &Array,
    plan: &JsValue,
    io: &JsValue,
    commit: bool,
) -> Result<(), JsValue> {
    let previous = get(plan, "previous");
    let next = get(plan, "next");
    let here = get(plan, "here");
    if previous != read(store, "syncBase.1", suffix)?
        || changed(&here, &snapshot(store, suffix, chats, io)?)?
    {
        return Err(err(
            "Perfil alterado durante a sincronização. Sincronize novamente.",
        ));
    }
    let rows = get(plan, "rows");
    if !commit || (previous == next && !changed(&here, &rows)?) {
        return Ok(());
    }
    for group in COLLECTIONS {
        let json = items(&rows, group, true)?;
        let current = read(store, group, suffix)?;
        if json != current && !(current.is_null() && json == "[]") {
            write(store, group, suffix, &json)?;
        }
    }
    for group in SINGLE {
        let value = get(&rows, group);
        if !value.is_undefined() {
            write(store, group, suffix, &value)?;
        }
    }
    write(store, "syncBase.1", suffix, &next)
}

#[wasm_bindgen]
pub async fn import_preferences(
    store: JsValue,
    suffix: String,
    io: JsValue,
) -> Result<(), JsValue> {
    let source = snapshot(&store, "", &Array::new(), &io)?;
    let dest = snapshot(&store, &suffix, &Array::new(), &io)?;
    for key in keys(&source).iter() {
        if !key.as_string().is_some_and(|s| s.starts_with("vcs.1/"))
            || lookup(&dest, &key)?.is_truthy()
        {
            continue;
        }
        let agent = parse(&lookup(&source, &key)?)?;
        for doc in get(&agent, "docs").dyn_into::<Array>()?.iter() {
            let id = get(&doc, "id");
            let file = wait(&io, "documentFile", &[&"".into(), &id]).await?;
            if file.is_truthy()
                && !wait(&io, "documentFile", &[&suffix.clone().into(), &id])
                    .await?
                    .is_truthy()
            {
                wait(&io, "documentFile", &[&suffix.clone().into(), &id, &file]).await?;
            }
        }
    }
    let rows = combined(&source, &dest);
    for group in COLLECTIONS {
        write(&store, group, &suffix, &items(&rows, group, false)?)?;
    }
    for group in SINGLE {
        let value = get(&source, group);
        if value.is_truthy() && !get(&dest, group).is_truthy() {
            write(&store, group, &suffix, &value)?;
        }
    }
    Ok(())
}

#[wasm_bindgen]
pub async fn profile_placements(
    local: Array,
    plan: JsValue,
    rows: JsValue,
    read_chat: Function,
) -> Result<Map, JsValue> {
    let original = index(&local);
    let placements = Map::new();
    let changes = get(&plan, "changes").dyn_into::<Map>()?;
    for chat in get(&plan, "chats").dyn_into::<Array>()?.iter() {
        let id = get(&chat, "id");
        let mut current = changes.get(&id);
        if current.is_undefined() {
            current = original.get(&id);
        }
        let folder = lookup(&rows, &row_key("place/", &id)?)?;
        if current.is_truthy() && folder != get(&current, "folder") {
            let approved = read_chat.call1(&JsValue::UNDEFINED, &id)?;
            let body = JsFuture::from(Promise::resolve(&approved)).await?;
            let copy = copy_record(&body)?;
            put(&copy, "folder", folder);
            placements.set(&id, &copy);
        }
    }
    Ok(placements)
}

#[cfg(test)]
mod tests {
    use super::identifier;

    #[test]
    fn profile_ids_occupy_a_single_ascii_path_segment() {
        assert!(identifier("Atlas-2026_a"));
        for id in ["", "p/q", "a b", "á", "a.", "\n", "a\0"] {
            assert!(!identifier(id), "unexpected profile identifier {id:?}");
        }
    }
}
