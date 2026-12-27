use super::*;

const LIMIT: f64 = 48.0 * 1024.0 * 1024.0;
const BATCH_UNITS: u32 = 128 * 1024;

#[wasm_bindgen]
pub async fn compress_history(data: JsValue, io: JsValue) -> Output {
    let input = call(&io, "encode", &[&JSON::stringify(&data)?.into()])?;
    if get(&input, "byteLength").as_f64().is_none_or(|n| n > LIMIT) {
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

async fn read_json(data: JsValue, io: JsValue) -> Output {
    let reader = call(&io, "reader", &[&data])?;
    let json = inflate(&reader).await;
    wait(&reader, "cancel", &[]).await?;
    json
}

#[wasm_bindgen]
pub async fn decompress_history(data: JsValue, io: JsValue) -> Output {
    parse(&read_json(data, io).await?)
}

struct Validator {
    resolve: Function,
    providers: Map,
    identifier: js_sys::RegExp,
    user: JsValue,
    assistant: JsValue,
}

impl Validator {
    fn valid_chat(&self, chat: &Record, id: &JsValue) -> Result<bool, JsValue> {
        let valid_id = id.is_string()
            && id
                .unchecked_ref::<JsString>()
                .match_(&self.identifier)
                .is_some();
        let settings = chat.settings();
        if !settings.is_object() {
            return Ok(false);
        }
        let settings = settings.unchecked_ref::<Record>();
        let provider = settings.provider();
        let turns = chat.turns();
        if !valid_id
            || chat.temporary().is_truthy()
            || !Number::is_safe_integer(&chat.updated())
            || !settings.system().is_string()
            || !provider.is_string()
            || !Array::is_array(&turns)
        {
            return Ok(false);
        }
        let model = settings.model();
        let mut expected = self.providers.get(&model);
        if expected.is_undefined() {
            expected = get(
                &self.resolve.call1(&JsValue::UNDEFINED, &model)?,
                "provider",
            );
            self.providers.set(&model, &expected);
        }
        if expected != provider {
            return Ok(false);
        }
        let turns = turns.unchecked_into::<Array>();
        Ok(turns.length() > 0
            && turns.iter().all(|turn| {
                if !turn.is_object() {
                    return false;
                }
                let turn = turn.unchecked_ref::<Record>();
                let message = |value: JsValue, role: &JsValue| {
                    let msg = value.unchecked_ref::<Record>();
                    value.is_object() && msg.role() == *role && msg.text().is_string()
                };
                message(turn.prompt(), &self.user) && message(turn.answer(), &self.assistant)
            }))
    }
}

#[wasm_bindgen]
pub async fn unpack_history(data: JsValue, io: JsValue) -> Result<Array, JsValue> {
    Ok(read_history(data, io).await?.rows)
}

#[derive(Default)]
struct Remote {
    rows: Array,
    json: Option<JsString>,
    index: u32,
    offset: u32,
}

impl Remote {
    // Advance only on the same parsed row, exact JSON and its delimiter.
    // On a mismatch the caller can retry at the same offset with the remote JSON.
    fn matches(&mut self, row: &JsValue, candidate: &JsValue) -> bool {
        let Some(json) = self.json.as_ref() else {
            return false;
        };
        if !candidate.is_string() || self.rows.get(self.index) != *row {
            return false;
        }
        let Some(end) = self
            .offset
            .checked_add(candidate.unchecked_ref::<JsString>().length())
        else {
            return false;
        };
        let more = self.index + 1 < self.rows.length();
        let delimiter = if more { "," } else { "]" };
        if end >= json.length()
            || json.slice(end, end + 1) != delimiter
            || JsValue::from(json.slice(self.offset, end)) != *candidate
        {
            return false;
        }
        if more {
            self.index += 1;
            self.offset = end + 1;
        } else {
            self.json = None;
        }
        true
    }
}

async fn read_history(data: JsValue, io: JsValue) -> Result<Remote, JsValue> {
    let json = read_json(data, io.clone()).await?;
    let list = parse(&json)?;
    let invalid = || err("O histórico não é compatível com esta versão.");
    if !Array::is_array(&list) {
        return Err(invalid());
    }
    let rows = list.unchecked_into::<Array>();
    let seen = Set::new(&JsValue::UNDEFINED);
    let validator = Validator {
        resolve: get(&io, "resolveModel").dyn_into::<Function>()?,
        providers: Map::new(),
        identifier: js_sys::RegExp::new("^[a-fA-F0-9-]{36}$", ""),
        user: "user".into(),
        assistant: "assistant".into(),
    };
    for row in rows.iter() {
        if !row.is_object() {
            return Err(invalid());
        }
        let row = row.unchecked_ref::<Record>();
        let id = row.id();
        if !validator.valid_chat(row, &id)? || seen.has(&id) {
            return Err(invalid());
        }
        seen.add(&id);
    }
    // Keep at most 16 MiB of UTF-16 text across the local snapshot read.
    let json = json.unchecked_into::<JsString>();
    let keep = rows.length() > 0
        && (BATCH_UNITS..=8 * 1024 * 1024).contains(&json.length())
        && json.slice(0, 1) == "[";
    Ok(Remote {
        rows,
        json: keep.then_some(json),
        index: 0,
        offset: 1,
    })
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
    if chat.unchecked_ref::<Record>().folder().is_undefined() {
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

// Indices refer to pending digests for this batch. Identical JSON uses
// one digest even when the local and remote object identities differ.
struct Pair {
    id: JsValue,
    left: Option<u32>,
    right: Option<u32>,
}

#[derive(Default)]
struct Batch {
    pairs: Vec<Pair>,
    promises: Array,
    units: u32,
}

impl Batch {
    fn append(&mut self, hash: &Function, json: &JsValue) -> Result<Option<u32>, JsValue> {
        if json.is_undefined() {
            return Ok(None);
        }
        self.units = self
            .units
            .saturating_add(json.unchecked_ref::<JsString>().length());
        let promise = hash.call1(&JsValue::UNDEFINED, json)?;
        Ok(Some(self.promises.push(&promise) - 1))
    }

    fn start(
        &mut self,
        ids: &mut impl Iterator<Item = JsValue>,
        here: &Map,
        there: &Map,
        remote: &mut Remote,
        hash: &Function,
    ) -> Result<(), JsValue> {
        for id in ids {
            let local = serialize(&here.get(&id))?;
            let row = there.get(&id);
            let matches = !row.is_undefined() && remote.matches(&row, &local);
            let left = self.append(hash, &local)?;
            let right = if matches {
                left
            } else {
                let serialized = serialize(&row)?;
                // A changed row can still prove the boundary for the next pair.
                // Stop reusing the wire text if even its own serialization differs.
                if remote.json.is_some()
                    && !row.is_undefined()
                    && !remote.matches(&row, &serialized)
                {
                    remote.json = None;
                }
                if local == serialized {
                    left
                } else {
                    self.append(hash, &serialized)?
                }
            };
            self.pairs.push(Pair { id, left, right });
            // Reserve two slots for the next pair if the versions differ.
            if self.promises.length() + 2 > BATCH_ROWS as u32 || self.units >= BATCH_UNITS {
                break;
            }
        }
        Ok(())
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
    let here = call(&io, "index", &[&local])?.dyn_into::<Map>()?;
    let remote = Remote {
        rows: remote,
        ..Remote::default()
    };
    plan_merge(here, remote, base, drafts, io).await
}

async fn plan_merge(
    here: Map,
    mut remote: Remote,
    base: JsValue,
    drafts: Set,
    io: JsValue,
) -> Output {
    let there = call(&io, "index", &[&remote.rows])?.dyn_into::<Map>()?;
    let keys = Array::from(&here.keys()).concat(&Array::from(&there.keys()));
    let ids = Array::from(&Set::new(&keys));
    let changes = Map::new();
    let next: JsValue = Object::new().into();
    // Legacy order is equal rows, remaining local rows, then insertions.
    let mut retained = Vec::new();
    let mut additions = Vec::new();
    let hash = get(&io, "hash").dyn_into::<Function>()?;
    let mut copies = 0;
    let mut upload = false;
    let mut ids = ids.iter().peekable();
    while ids.peek().is_some() {
        let mut batch = Batch::default();
        let started = batch.start(&mut ids, &here, &there, &mut remote, &hash);
        // Overlap local hashing with remote serialization. Observe all
        // pending rejections even if serializing a later row failed.
        let digests = JsFuture::from(Promise::all(&batch.promises)).await?;
        started?;
        let digests = digests.unchecked_into::<Array>();
        for pair in batch.pairs {
            let id = pair.id;
            let digest = |index: Option<u32>| index.map_or(JsValue::UNDEFINED, |i| digests.get(i));
            let left = digest(pair.left);
            if pair.left == pair.right && pair.left.is_some() {
                insert(&next, &id, &left)?;
                continue;
            }
            let right = digest(pair.right);
            if !left.is_undefined() && left == right {
                insert(&next, &id, &left)?;
                continue;
            }
            let previous = lookup(&base, &id)?;
            let b = there.get(&id);
            if unchanged(&b, &right, &previous, &io).await? {
                upload = true;
                if !left.is_undefined() {
                    retained.push((id, left));
                }
                continue;
            }
            let a = here.get(&id);
            let same = unchanged(&a, &left, &previous, &io).await?;
            if b.is_undefined() && (drafts.has(&id) || !same) {
                upload = true;
                retained.push((id, left));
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
                    here.set(&id, &incoming);
                    changes.set(&id, &incoming);
                    if a.is_undefined() {
                        additions.push((id, Some(right)));
                    } else {
                        retained.push((id, right));
                    }
                }
            } else {
                retained.push((id, left));
                let copy = conflict_copy(&b, &io)?;
                let id = get(&copy, "id");
                here.set(&id, &copy);
                changes.set(&id, &copy);
                additions.push((id, None));
                copies += 1;
                upload = true;
            }
        }
    }
    let chats = call(&io, "project", &[&here, &"folder".into()])?.dyn_into::<Array>()?;
    for (id, digest) in retained {
        insert(&next, &id, &digest)?;
    }
    // Only conflict copies have new bytes to hash.
    for (id, digest) in additions {
        let digest = match digest {
            Some(value) => value,
            None => wait(&io, "hash", &[&JSON::stringify(&here.get(&id))?.into()]).await?,
        };
        insert(&next, &id, &digest)?;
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
    let remote = read_history(get(&job, "data"), io.clone()).await?;
    let local = wait(&db, "cloudSnapshot", &[]).await?;
    let chats = get(&local, "chats").dyn_into::<Array>()?;
    let recent = get(&local, "recent").dyn_into::<Array>()?;
    let old_file = get(&local, "file");
    // Absence means deletion only within the same Drive file. Older clients
    // stored no ID, so recognize an empty first revision as a new file.
    let replaced = if old_file.is_undefined() {
        get(&file, "version") == "1" && remote.rows.length() == 0
    } else {
        old_file != get(&file, "id")
    };
    let base = if replaced {
        Object::new().into()
    } else {
        get(&local, "base")
    };
    let present = call(&io, "index", &[&chats])?.dyn_into::<Map>()?;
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
