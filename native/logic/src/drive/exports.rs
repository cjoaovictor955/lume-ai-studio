//! Human-readable copies are an output only. Never consume them as a sync
//! source or overwrite a manually edited file, even if the chat ID matches.
use super::*;
use std::collections::HashSet;

const FOLDER: &str = "application/vnd.google-apps.folder";
const MAX_STAMPS: u32 = 2048;
fn checked_id(file: &JsValue) -> Result<String, JsValue> {
    let id = field(file, "id");
    if !is_id(&id) || truth(file, "shared") {
        return Err(err("Confira a privacidade da pasta Lume no Drive."));
    }
    Ok(id)
}
fn json_copy(chat: &JsValue) -> JsValue {
    let messages = Array::new();
    for turn in arr(chat, "turns").iter() {
        for (key, role) in [("prompt", "user"), ("answer", "assistant")] {
            messages.push(&obj(&[
                ("role", role.into()),
                ("content", get(&get(&turn, key), "text")),
            ]));
        }
    }
    let title = if truth(chat, "name") {
        get(chat, "name")
    } else if truth(chat, "autoTitle") {
        get(chat, "autoTitle")
    } else {
        "".into()
    };
    obj(&[
        ("version", 1.into()),
        ("id", get(chat, "id")),
        ("title", title),
        ("messages", messages.into()),
    ])
}
impl Drive {
    async fn list(&self, filter: &str) -> Result<Array, JsValue> {
        let params = obj(&[
            ("spaces", "drive".into()),
            ("q", format!("trashed=false and {filter}").into()),
            ("pageSize", "1000".into()),
            (
                "fields",
                "nextPageToken,files(id,shared,sha256Checksum,appProperties)".into(),
            ),
        ]);
        let out = Array::new();
        let mut tokens = HashSet::new();
        loop {
            let page = self.files(&params).await?;
            if !Array::is_array(&get(&page, "files")) {
                return Err(err("Lista de arquivos inválida."));
            }
            for item in arr(&page, "files").iter() {
                out.push(&item);
            }
            let token = field(&page, "nextPageToken");
            if token.is_empty() {
                return Ok(out);
            }
            if !tokens.insert(token.clone()) {
                return Err(err("Página do Drive repetida."));
            }
            put(&params, "pageToken", token)
        }
    }

    fn labels(&self, chat: &JsValue) -> Output {
        let labels = Map::new();
        for turn in arr(chat, "turns").iter() {
            let model = get(&get(&turn, "answer"), "model");
            if labels.has(&model) {
                continue;
            }
            if !model.is_string() || text_len(&model) > 256 || labels.size() >= 8 {
                return Ok(JsValue::UNDEFINED);
            }
            let label = call(&self.host, "modelLabel", &[&model])?;
            if text_len(&label) > 256 {
                return Ok(JsValue::UNDEFINED);
            }
            labels.set(&model, &label);
        }
        Ok(labels.into())
    }
    fn matches(
        &self,
        stamp: &JsValue,
        source: &JsValue,
        previous: &JsValue,
    ) -> Result<bool, JsValue> {
        if nullish(stamp)
            || get(stamp, "source") != *source
            || get(stamp, "hash") != get(previous, "sha256Checksum")
        {
            return Ok(false);
        }
        let labels = get(stamp, "labels");
        if labels.is_truthy() {
            if get(stamp, "language") != call(&self.host, "locale", &[])? {
                return Ok(false);
            }
            let labels = labels.unchecked_into::<Map>();
            for key in Array::from(&labels.keys()).iter() {
                if call(&self.host, "modelLabel", &[&key])? != labels.get(&key) {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }
    async fn export_format(
        &self,
        fmt: &str,
        folder: &str,
        rows: &Array,
        digests: &JsValue,
        reader: &JsValue,
        cache: &JsValue,
    ) -> Result<u32, JsValue> {
        let mut written = 0;
        let json = fmt == "json";
        let mime = if json {
            "application/json"
        } else {
            "text/markdown"
        };
        let files = self
            .list(&format!("'{folder}' in parents and mimeType='{mime}'"))
            .await?;
        let known = Map::new();
        for file in files.iter() {
            let props = get(&file, "appProperties");
            if truth(&props, "chat")
                && !truth(&file, "shared")
                && truth(&file, "sha256Checksum")
                && get(&file, "sha256Checksum") == get(&props, "hash")
            {
                known.set(&get(&props, "chat"), &file);
            }
        }
        let next = Map::new();
        let cached = get(cache, fmt);
        for row in rows.iter() {
            let id = get(&row, "id");
            let previous = known.get(&id);
            let prior = if previous.is_truthy() {
                Some(checked_id(&previous)?)
            } else {
                None
            };
            let source = assoc(digests, &id)?;
            let remember = source.is_truthy() && next.size() < MAX_STAMPS;
            if cached.is_truthy() {
                let stamp = cached.unchecked_ref::<Map>().get(&id);
                if self.matches(&stamp, &source, &previous)? {
                    if remember {
                        next.set(&id, &stamp);
                    }
                    continue;
                }
            }
            let chat = wait(reader, "call", &[&JsValue::UNDEFINED, &id]).await?;
            let labels = if remember && !json {
                self.labels(&chat)?
            } else {
                JsValue::UNDEFINED
            };
            let language = if labels.is_truthy() {
                call(&self.host, "locale", &[])?
            } else {
                JsValue::UNDEFINED
            };
            let parts = if json {
                Array::of1(&call(&self.host, "pretty", &[&json_copy(&chat)])?).into()
            } else {
                call(&self.host, "markdown", &[&chat])?
            };
            let body = call(&self.host, "blob", &[&parts, &mime.into()])?;
            let hash = wait(&self.host, "digest", &[&body]).await?;
            if remember && (json || labels.is_truthy()) {
                next.set(
                    &id,
                    &obj(&[
                        ("source", source),
                        ("hash", hash.clone()),
                        ("labels", labels),
                        ("language", language),
                    ]),
                );
            }
            if hash == get(&previous, "sha256Checksum") {
                continue;
            }
            let title = if truth(&chat, "name") {
                get(&chat, "name")
            } else {
                get(&get(&arr(&chat, "turns").get(0), "prompt"), "text")
            };
            let name = call(&self.host, "filename", &[&title, &id, &fmt.into()])?;
            let metadata = obj(&[
                ("name", name),
                ("appProperties", obj(&[("chat", id), ("hash", hash)])),
            ]);
            let (method, path) = if let Some(id) = prior {
                ("PATCH", format!("/{id}"))
            } else {
                put(&metadata, "parents", Array::of1(&folder.into()));
                ("POST", String::new())
            };
            let body = call(&self.host, "multipart", &[&metadata, &body])?;
            let opts = obj(&[("method", method.into()), ("body", body)]);
            self.request(&format!("{UPLOAD}{path}?uploadType=multipart"), &opts)
                .await?;
            written += 1;
        }
        put(cache, fmt, next);
        Ok(written)
    }
    pub(super) async fn exports(
        &self,
        plan: &JsValue,
        reader: &JsValue,
    ) -> Result<Option<u32>, JsValue> {
        let folders = self
            .list(&format!(
                "mimeType='{FOLDER}' and appProperties has {{ key='lume' and value='exports-v1' }}"
            ))
            .await?;
        let file = match folders.length() {
            0 => {
                let meta = obj(&[
                    ("name", "Lume".into()),
                    ("mimeType", FOLDER.into()),
                    ("appProperties", obj(&[("lume", "exports-v1".into())])),
                ]);
                let opts = post(JSON::stringify(&meta)?.into());
                put(
                    &opts,
                    "headers",
                    obj(&[("Content-Type", "application/json".into())]),
                );
                self.json(&format!("{FILES}?fields=id,shared"), &opts)
                    .await?
            }
            1 => folders.get(0),
            _ => {
                return Err(err(
                    "Há mais de uma pasta Lume. Verifique as cópias no Drive.",
                ));
            }
        };
        let folder = checked_id(&file)?;
        put(&self.account, "folder", folder.as_str());
        let by_account = get(&self.host, "exportsByAccount");
        let mut cache = call(&by_account, "get", &[&self.account])?;
        if get(&cache, "id") != get(&self.account, "id")
            || get(&cache, "folder") != get(&self.account, "folder")
        {
            cache = copy_fields(&self.account, &["id", "folder"]);
            call(&by_account, "set", &[&self.account, &cache])?;
        }
        let rows = recent_first(&arr(plan, "chats"));
        let mut failed = false;
        let mut json_writes = None;
        for (fmt, active) in [
            ("json", get(&self.account, "jsonCopies") == true),
            ("md", truth(&self.account, "exports")),
        ] {
            if active {
                match self
                    .export_format(fmt, &folder, &rows, &get(plan, "next"), reader, &cache)
                    .await
                {
                    Ok(count) if fmt == "json" => json_writes = Some(count),
                    Ok(_) => {}
                    Err(_) => failed = true,
                }
            }
        }
        if failed {
            Err(err("Exportação pendente."))
        } else {
            Ok(json_writes)
        }
    }
}
