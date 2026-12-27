//! Publish part zero last. A second device must validate every part of
//! an existing remote file before creating the local File or setting its mark.
use super::*;
const PART: u64 = 6 * 1024 * 1024;

fn name(id: &str, i: u64) -> Result<String, JsValue> {
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(err("Identificador de documento inválido."));
    }
    Ok(format!("lume-doc-1-{id}-{i}.enc"))
}

struct Part {
    bytes: JsValue,
    mime: JsValue,
    size: u64,
    digest: JsValue,
}
impl Drive {
    async fn part(&self, name: &str, file: &JsValue) -> Result<Part, JsValue> {
        let packed = self.read(file, name).await?;
        let part = wait(&self.host, "decompress", &[&packed]).await?;
        let data = get(&part, "data");
        let mime = get(&part, "mime");
        let size = num(&get(&part, "size")).unwrap_or_default();
        if !data.is_string()
            || !mime.is_string()
            || size.fract() != 0.
            || !(1.0..=9007199254740991.0).contains(&size)
        {
            return Err(err("Parte de documento inválida."));
        }
        if text_len(&data) as u64 > PART * 4 / 3 {
            return Err(err("Parte de documento extensa demais."));
        }
        let bytes = call(&self.host, "decodeBytes", &[&data])?;
        let len = get(&bytes, "length").as_f64().unwrap_or_default() as u64;
        let digest = get(&part, "digest");
        if len == 0 || len > PART || wait(&self.host, "checksum", &[&bytes]).await? != digest {
            return Err(err("Falha na verificação do documento."));
        }
        Ok(Part {
            bytes,
            size: size as u64,
            mime,
            digest,
        })
    }

    async fn local_bytes(&self, local: &JsValue, index: u64) -> Output {
        wait(
            &self.host,
            "fileBytes",
            &[
                local,
                &((PART * index) as f64).into(),
                &((PART * (index + 1)) as f64).into(),
            ],
        )
        .await
    }
    async fn upload_parts(&self, local: &JsValue, id: &str, size: u64) -> Result<(), JsValue> {
        for i in (0..size.div_ceil(PART)).rev() {
            let part_name = name(id, i)?;
            let bytes = self.local_bytes(local, i).await?;
            let digest = wait(&self.host, "checksum", &[&bytes]).await?;
            if i > 0 {
                let previous = self.find(&part_name).await?;
                if !nullish(&previous) {
                    let prior = self.part(&part_name, &previous).await?;
                    if prior.size != size
                        || prior.digest != digest
                        || prior.mime != get(local, "type")
                    {
                        return Err(err(CONFLICT));
                    }
                    continue;
                }
            }
            let data = call(&self.host, "base64", &[&bytes])?;
            let part = obj(&[
                ("size", size.to_string().into()),
                ("mime", get(local, "type")),
                ("data", data),
                ("digest", digest),
            ]);
            self.write(&part, &JsValue::UNDEFINED, &part_name).await?;
        }
        Ok(())
    }
    async fn download_parts(
        &self,
        doc: &JsValue,
        head: &JsValue,
        local: &JsValue,
    ) -> Result<u64, JsValue> {
        let id = field(doc, "id");
        let start = self.part(&name(&id, 0)?, head).await?;
        if local.is_truthy() && get(local, "size") != start.size as f64 {
            return Err(err(
                "Há duas versões do documento. Adicione uma cópia com outro nome.",
            ));
        }
        let parts = Array::new();
        for i in 0..start.size.div_ceil(PART) {
            let next;
            let part = if i == 0 {
                &start
            } else {
                let part_name = name(&id, i)?;
                let version = self.find(&part_name).await?;
                if nullish(&version) {
                    return Err(err(
                        "Documento incompleto no Drive. Sincronize o aparelho de origem.",
                    ));
                }
                next = self.part(&part_name, &version).await?;
                &next
            };
            if part.size != start.size
                || part.mime != start.mime
                || get(&part.bytes, "length") != PART.min(start.size - i * PART) as f64
            {
                return Err(err("Parte de documento incompatível."));
            }
            if local.is_truthy() {
                let bytes = self.local_bytes(local, i).await?;
                if wait(&self.host, "checksum", &[&bytes]).await? != part.digest {
                    return Err(err(CONFLICT));
                }
            } else {
                parts.push(&call(
                    &self.host,
                    "blob",
                    &[&Array::of1(&part.bytes), &"".into()],
                )?);
            }
        }
        if !local.is_truthy() {
            let file = call(
                &self.host,
                "file",
                &[&parts, &get(doc, "name"), &start.mime],
            )?;
            wait(
                &self.host,
                "documentFile",
                &[&self.suffix().into(), &id.into(), &file],
            )
            .await?;
        }
        Ok(start.size)
    }
    pub(super) async fn documents(&self, store: &JsValue, rows: &JsValue) -> Result<u32, JsValue> {
        let docs = Map::new();
        for key in Object::keys(rows.unchecked_ref::<Object>()).iter() {
            if !string(&key).starts_with("vcs.1/") {
                continue;
            }
            let vcs = JSON::parse(&string(&assoc(rows, &key)?))?;
            if !Array::is_array(&get(&vcs, "docs")) {
                return Err(err("Documentos de VCS inválidos."));
            }
            for doc in arr(&vcs, "docs").iter() {
                docs.set(&get(&doc, "id"), &doc);
            }
        }
        let suffix = self.suffix().into();
        let mut missing = 0;
        for doc in Array::from(&docs.values()).iter() {
            let id = get(&doc, "id");
            let mark = call(&self.host, "documentMark", &[&suffix, &id])?;
            let local = wait(&self.host, "documentFile", &[&suffix, &id]).await?;
            let size = num(&get(&local, "size")).unwrap_or_default() as u64;
            if size > 0 && call(store, "getItem", &[&mark])?.as_string() == Some(size.to_string()) {
                continue;
            }
            let head = self.find(&name(&string(&id), 0)?).await?;
            let size = if nullish(&head) {
                if size == 0 {
                    missing += 1;
                    continue;
                }
                self.upload_parts(&local, &string(&id), size).await?;
                size
            } else {
                self.download_parts(&doc, &head, &local).await?
            };
            call(store, "setItem", &[&mark, &size.to_string().into()])?;
        }
        Ok(missing)
    }
}

#[wasm_bindgen]
pub async fn sync_documents(
    host: JsValue,
    account: JsValue,
    store: JsValue,
    rows: JsValue,
) -> Result<u32, JsValue> {
    Drive::new(host, account).documents(&store, &rows).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_names_do_not_overlap_chunks() {
        let id = "01234567-0123-0123-0123-0123456789ab";
        assert_eq!(
            name(id, 0).unwrap(),
            "lume-doc-1-01234567-0123-0123-0123-0123456789ab-0.enc"
        );
        assert_ne!(name(id, 0).unwrap(), name(id, 10).unwrap());
        assert_eq!(PART % 3, 0);
    }
}
