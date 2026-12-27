use super::*;

const LIMIT: f64 = 48.0 * 1024.0 * 1024.0;
const BATCH_ROWS: usize = 16;
const BATCH_UNITS: u32 = 128 * 1024;

#[wasm_bindgen]
pub async fn compress_history(data: JsValue, io: JsValue) -> Output {
    let input = call(&io, "blob", &[&JSON::stringify(&data)?.into()])?;
    if get(&input, "size").as_f64().is_none_or(|n| n > LIMIT) {
        return Err(err(
            "Histórico acima de 48 MiB. Seus dados locais foram preservados.",
        ));
    }
    let packed = wait(&io, "gzip", &[&input]).await?;
    let max = get(&io, "maxFile")
        .as_f64()
        .ok_or_else(|| err("Limite de arquivo inválido."))?;
    if get(&packed, "byteLength")
        .as_f64()
        .is_none_or(|n| n > max - 48.0)
    {
        return Err(err("Histórico compactado acima de 16 MiB."));
    }
    Ok(packed)
}

async fn inflate(reader: &JsValue) -> Output {
    let mut size = 0.0;
    let chunks = Array::new();
    loop {
        let part = wait(reader, "read", &[]).await?;
        if get(&part, "done").is_truthy() {
            break;
        }
        let bytes = get(&part, "value");
        size += get(&bytes, "byteLength")
            .as_f64()
            .ok_or_else(|| err("Bloco de histórico inválido."))?;
        if size > LIMIT {
            return Err(err("Arquivo de histórico grande demais."));
        }
        chunks.push(&call(reader, "decode", &[&bytes])?);
    }
    chunks.push(&call(reader, "finish", &[])?);
    Ok(chunks.join("").into())
}

#[wasm_bindgen]
pub async fn decompress_history(data: JsValue, io: JsValue) -> Output {
    let reader = call(&io, "reader", &[&data])?;
    let json = inflate(&reader).await;
    wait(&reader, "cancel", &[]).await?;
    parse(&json?)
}

fn valid_chat(chat: &JsValue, resolve: &Function) -> Result<bool, JsValue> {
    let valid_id = get(chat, "id")
        .as_string()
        .is_some_and(|id| id.len() == 36 && id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-'));
    let settings = get(chat, "settings");
    let provider = get(&settings, "provider");
    let turns = get(chat, "turns");
    if !valid_id
        || get(chat, "temporary").is_truthy()
        || !Number::is_safe_integer(&get(chat, "updated"))
        || !get(&settings, "system").is_string()
        || !provider.is_string()
        || get(
            &resolve.call1(&JsValue::UNDEFINED, &get(&settings, "model"))?,
            "provider",
        ) != provider
        || !Array::is_array(&turns)
    {
        return Ok(false);
    }
    let turns = turns.unchecked_into::<Array>();
    Ok(turns.length() > 0
        && turns.iter().all(|turn| {
            let prompt = get(&turn, "prompt");
            let answer = get(&turn, "answer");
            get(&prompt, "role") == "user"
                && get(&prompt, "text").is_string()
                && get(&answer, "role") == "assistant"
                && get(&answer, "text").is_string()
        }))
}

#[wasm_bindgen]
pub async fn unpack_history(data: JsValue, io: JsValue) -> Result<Array, JsValue> {
    let list = decompress_history(data, io.clone()).await?;
    let invalid = || err("O histórico não é compatível com esta versão.");
    if !Array::is_array(&list) {
        return Err(invalid());
    }
    let rows = list.unchecked_into::<Array>();
    let seen = Set::new(&JsValue::UNDEFINED);
    let resolve = get(&io, "resolveModel").dyn_into::<Function>()?;
    for row in rows.iter() {
        let id = get(&row, "id");
        if !valid_chat(&row, &resolve)? || seen.has(&id) {
            return Err(invalid());
        }
        seen.add(&id);
    }
    Ok(rows)
}

#[wasm_bindgen]
pub fn shared_chat(chat: &JsValue) -> Output {
    let copy = copy_record(chat)?;
    remove(&copy, &"folder".into())?;
    Ok(copy)
}

fn serialize(chat: &JsValue) -> Output {
    if chat.is_undefined() {
        return Ok(JsValue::UNDEFINED);
    }
    // Skip copying chats without a device-local folder in the hot hash path.
    if get(chat, "folder").is_undefined() {
        Ok(JSON::stringify(chat)?.into())
    } else {
        Ok(JSON::stringify(&shared_chat(chat)?)?.into())
    }
}

async fn unchanged(
    chat: &JsValue,
    digest: &JsValue,
    base: &JsValue,
    io: &JsValue,
) -> Result<bool, JsValue> {
    if digest == base {
        return Ok(true);
    }
    // Older clients included the device's folder ID in the saved digest.
    if !base.is_undefined() && !get(chat, "folder").is_undefined() {
        return Ok(wait(io, "hash", &[&JSON::stringify(chat)?.into()]).await? == *base);
    }
    Ok(false)
}

fn conflict_copy(chat: &JsValue, io: &JsValue) -> Output {
    let copy = shared_chat(chat)?;
    let mut name = get(chat, "name");
    if !name.is_truthy() {
        let first = get(chat, "turns").unchecked_into::<Array>().get(0);
        let text = get(&get(&first, "prompt"), "text").dyn_into::<JsString>()?;
        name = text.slice(0, 55).into();
    }
    put(&copy, "id", call(io, "uuid", &[])?);
    put(
        &copy,
        "name",
        JsString::from("Outra versão · ").concat(&name),
    );
    Ok(copy)
}

// Indices refer to serialized values for this batch. Identical JSON uses
// one digest even when the local and remote object identities differ.
struct Pair {
    id: JsValue,
    left: Option<u32>,
    right: Option<u32>,
}

#[derive(Default)]
struct Batch {
    pairs: Vec<Pair>,
    values: Vec<JsValue>,
    units: u32,
}

impl Batch {
    fn append(&mut self, json: JsValue) -> Option<u32> {
        if json.is_undefined() {
            return None;
        }
        let offset = self.values.len() as u32;
        self.units = self
            .units
            .saturating_add(json.unchecked_ref::<JsString>().length());
        self.values.push(json);
        Some(offset)
    }

    fn add(&mut self, id: JsValue, local: JsValue, remote: JsValue) {
        let same = local == remote;
        let left = self.append(local);
        let right = if same { left } else { self.append(remote) };
        self.pairs.push(Pair { id, left, right });
    }

    fn full(&self) -> bool {
        self.pairs.len() >= BATCH_ROWS || self.units >= BATCH_UNITS
    }
}

#[wasm_bindgen]
pub async fn merge_history(
    local: Array,
    remote: Array,
    base: JsValue,
    drafts: Set,
    io: JsValue,
) -> Output {
    plan_merge(index(&local), remote, base, drafts, io).await
}

async fn plan_merge(here: Map, remote: Array, base: JsValue, drafts: Set, io: JsValue) -> Output {
    let there = index(&remote);
    let keys = Array::from(&here.keys()).concat(&Array::from(&there.keys()));
    let ids = Array::from(&Set::new(&keys));
    let changes = Map::new();
    let next: JsValue = Object::new().into();
    let retained = Map::new();
    let hash = get(&io, "hash").dyn_into::<Function>()?;
    let mut copies = 0;
    let mut upload = false;
    let mut batch = Batch::default();
    for (i, id) in ids.iter().enumerate() {
        let local = serialize(&here.get(&id))?;
        let remote = serialize(&there.get(&id))?;
        batch.add(id, local, remote);
        if !batch.full() && i + 1 < ids.length() as usize {
            continue;
        }
        // Bound concurrent WebCrypto buffers. Apply results in original key
        // order regardless of the order in which the promises resolved.
        let count = batch.values.len().min(BATCH_ROWS);
        let (first, rest) = batch.values.split_at(count);
        let mut digests = hashes(&hash, first).await?;
        if !rest.is_empty() {
            digests = digests.concat(&hashes(&hash, rest).await?);
        }
        batch.values.clear();
        batch.units = 0;
        for pair in batch.pairs.drain(..) {
            let id = pair.id;
            let digest = |index: Option<u32>| index.map_or(JsValue::UNDEFINED, |i| digests.get(i));
            let left = digest(pair.left);
            let right = digest(pair.right);
            if !left.is_undefined() && left == right {
                insert(&next, &id, &left)?;
                continue;
            }
            if !left.is_undefined() {
                retained.set(&id, &left);
            }
            let a = here.get(&id);
            let b = there.get(&id);
            let previous = lookup(&base, &id)?;
            if unchanged(&b, &right, &previous, &io).await? {
                upload = true;
                continue;
            }
            let same = unchanged(&a, &left, &previous, &io).await?;
            if b.is_undefined() && (drafts.has(&id) || !same) {
                upload = true;
            } else if same || a.is_undefined() {
                if b.is_undefined() {
                    here.delete(&id);
                    changes.set(&id, &JsValue::UNDEFINED);
                } else {
                    let incoming = shared_chat(&b)?;
                    let folder = get(&a, "folder");
                    if !folder.is_undefined() {
                        put(&incoming, "folder", folder);
                    }
                    retained.set(&id, &right);
                    here.set(&id, &incoming);
                    changes.set(&id, &incoming);
                }
            } else {
                let copy = conflict_copy(&b, &io)?;
                let id = get(&copy, "id");
                here.set(&id, &copy);
                changes.set(&id, &copy);
                copies += 1;
                upload = true;
            }
        }
    }
    let chats = Array::new();
    // Keep the legacy key order. Only conflict copies need a fresh digest.
    for row in Array::from(&here.values()).iter() {
        let chat = shared_chat(&row)?;
        let id = get(&chat, "id");
        if lookup(&next, &id)?.is_undefined() {
            let digest = if retained.has(&id) {
                retained.get(&id)
            } else {
                wait(&io, "hash", &[&JSON::stringify(&chat)?.into()]).await?
            };
            insert(&next, &id, &digest)?;
        }
        chats.push(&chat);
    }
    Ok(obj(&[
        ("chats", chats.into()),
        ("next", next),
        ("changes", changes.into()),
        ("copies", copies.into()),
        ("upload", upload.into()),
    ]))
}

#[wasm_bindgen]
pub async fn prepare_history(db: JsValue, job: JsValue, io: JsValue, delta: bool) -> Output {
    let file = get(&job, "file");
    let remote = unpack_history(get(&job, "data"), io.clone()).await?;
    let local = wait(&db, "cloudSnapshot", &[]).await?;
    let chats = get(&local, "chats").dyn_into::<Array>()?;
    let recent = get(&local, "recent").dyn_into::<Array>()?;
    let old_file = get(&local, "file");
    // Absence means deletion only within the same Drive file. Older clients
    // stored no ID, so recognize an empty first revision as a new file.
    let replaced = if old_file.is_undefined() {
        get(&file, "version") == "1" && remote.length() == 0
    } else {
        old_file != get(&file, "id")
    };
    let base = if replaced {
        Object::new().into()
    } else {
        get(&local, "base")
    };
    let present = index(&chats);
    let drafts = Set::new(&JsValue::UNDEFINED);
    let versioned = Set::new(&JsValue::UNDEFINED);
    for row in recent.iter() {
        let id = get(&row, "id");
        // A sidebar revision without its body isn't an explicit deletion.
        if lookup(&base, &id)?.is_truthy() && !present.has(&id) {
            return Err(err(
                "Histórico local incompleto. A cópia do Drive foi preservada.",
            ));
        }
        if get(&row, "draft").is_truthy() || get(&row, "pending").is_truthy() {
            drafts.add(&id);
        }
        if get(&row, "version").is_truthy() {
            versioned.add(&id);
        }
    }
    let plan = plan_merge(present, remote, base, drafts, io.clone()).await?;
    let merged = get(&plan, "chats").dyn_into::<Array>()?;
    let packed = if get(&plan, "upload").is_truthy() {
        compress_history(merged.clone().into(), io).await?
    } else {
        JsValue::UNDEFINED
    };
    if !delta {
        return Ok(obj(&[("local", local), ("plan", plan), ("packed", packed)]));
    }

    // Structured clone must not carry unchanged bodies back to the UI.
    // Legacy bodies without a revision cannot be re-read by revision.
    let changes = get(&plan, "changes").dyn_into::<Map>()?;
    let legacy = Map::new();
    let placements = Array::new();
    for chat in chats.iter() {
        let id = get(&chat, "id");
        if !versioned.has(&id) && !changes.has(&id) {
            legacy.set(&id, &chat);
        }
        placements.push(&obj(&[("id", id), ("folder", get(&chat, "folder"))]));
    }
    let revisions = Array::new();
    for chat in merged.iter() {
        revisions.push(&obj(&[
            ("id", get(&chat, "id")),
            ("updated", get(&chat, "updated")),
        ]));
    }
    let summary = copy_record(&local)?;
    put(&summary, "chats", placements);
    put(&plan, "chats", revisions);
    Ok(obj(&[
        ("local", summary),
        ("plan", plan),
        ("packed", packed),
        ("legacy", legacy.into()),
    ]))
}
