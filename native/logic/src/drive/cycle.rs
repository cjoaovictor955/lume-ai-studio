use super::*;

#[wasm_bindgen]
pub async fn copy_local(
    host: JsValue,
    account: JsValue,
    local: JsValue,
    connected: JsValue,
    store: JsValue,
) -> Result<(), JsValue> {
    let d = Drive::new(host, account);
    let suffix: JsValue = d.suffix().into();
    if !truth(&d.account, "id")
        || truth(&local, "suffix")
        || (connected.is_truthy() && get(&connected, "suffix") != suffix)
    {
        return Err(err("Perfil local inválido."));
    }
    let target = if connected.is_truthy() {
        connected
    } else {
        wait(&d.host, "open", &[&suffix]).await?
    };
    let source = wait(&local, "cloudSnapshot", &[]).await?;
    let before = wait(&target, "cloudSnapshot", &[]).await?;
    let existing = Set::new(&JsValue::UNDEFINED);
    for row in arr(&before, "recent").iter() {
        existing.add(&get(&row, "id"));
    }
    let imports = Map::new();
    let base = get(&before, "base");
    for chat in arr(&source, "chats").iter() {
        let id = get(&chat, "id");
        if !existing.has(&id) && !assoc(&base, &id)?.is_truthy() {
            let item = if nullish(&store) {
                call(&d.host, "sharedChat", &[&chat])?
            } else {
                chat
            };
            imports.set(&id, &item);
        }
    }
    if !nullish(&store) {
        wait(&d.host, "importPreferences", &[&store, &suffix]).await?;
    }
    wait(&target, "applyCloud", &[&before, &imports, &base]).await?;
    if !nullish(&store) {
        wait(&d.host, "importDesks", &[&suffix]).await?;
    }
    Ok(())
}

struct Cycle {
    d: Drive,
    db: JsValue,
    store: JsValue,
    receive: JsValue,
    local: JsValue,
    plan: JsValue,
    applied: JsValue,
    reader: JsValue,
    code: JsValue,
    history: JsValue,
}
impl Cycle {
    async fn notify(&self, changes: &JsValue) -> Result<(), JsValue> {
        if self.receive.is_truthy() {
            let count = arr(&self.plan, "chats").length().into();
            wait(
                &self.receive,
                "call",
                &[&JsValue::UNDEFINED, changes, &count, &self.code],
            )
            .await?;
        }
        Ok(())
    }
    /// Profile writes are optional and always follow the history commit.
    /// A stale folder update must be guarded by that exact committed revision.
    async fn profile(&self) -> Result<(JsValue, bool, bool, bool), JsValue> {
        let d = &self.d;
        let file = d.find(PROFILE).await?;
        let suffix = get(&self.db, "suffix");
        let data = if file.is_truthy() {
            let raw = d.read(&file, "lume-profile-1").await?;
            let decoded = wait(&d.host, "decompress", &[&raw]).await?;
            call(&d.host, "validateProfile", &[&decoded])?
        } else {
            let key: JsValue = format!("lume.syncBase.1{}", string(&suffix)).into();
            let prev = call(&self.store, "getItem", &[&key])?;
            if !nullish(&prev) {
                let rows = JSON::parse(&string(&prev))?;
                if !rows.is_object() || Object::keys(rows.unchecked_ref::<Object>()).length() > 0 {
                    return Err(err(
                        "O perfil privado foi removido do Drive. As preferências locais foram mantidas.",
                    ));
                }
            }
            obj(&[])
        };
        let ids = Set::new(&JsValue::UNDEFINED);
        for c in arr(&self.plan, "chats").iter() {
            ids.add(&get(&c, "id"));
        }
        let chats = get(&self.local, "chats");
        let profile = wait(
            &d.host,
            "profilePlan",
            &[&self.store, &suffix, &chats, &data, &ids],
        )
        .await?;
        let rows = get(&profile, "rows");
        let missing = d.documents(&self.store, &rows).await? != 0;
        let upload = truth(&profile, "upload");
        if upload {
            d.write(&rows, &file, PROFILE).await?
        }
        call(&profile, "verify", &[])?;
        let copies = num(&get(&self.plan, "copies")).unwrap_or_default()
            + num(&get(&profile, "copies")).unwrap_or_default();
        put(&self.plan, "copies", copies);
        let placements = wait(
            &d.host,
            "profilePlacements",
            &[&chats, &self.plan, &rows, &self.reader],
        )
        .await?;
        let placed = placements.unchecked_ref::<Map>().size() > 0;
        if placed {
            wait(
                &self.db,
                "applyCloud",
                &[
                    &self.applied,
                    &placements,
                    &get(&self.plan, "next"),
                    &get(&self.history, "id"),
                ],
            )
            .await?;
            let changes = get(&self.plan, "changes").unchecked_into::<Map>();
            placements
                .unchecked_ref::<Map>()
                .for_each(&mut |value, key| {
                    changes.set(&key, &value);
                });
        }
        call(&profile, "commit", &[])?;
        if placed {
            self.notify(&placements).await?
        }
        Ok((file, upload, missing, truth(&profile, "changed")))
    }

    // Older clients replace the whole profile. Keep Work and Code in an
    // independent private file so those writes cannot discard project data.
    async fn desks(&self) -> Result<(JsValue, JsValue), JsValue> {
        let d = &self.d;
        let suffix = get(&self.db, "suffix");
        let key: JsValue = format!("lume.deskDrive.1{}", string(&suffix)).into();
        let previous = call(&self.store, "getItem", &[&key])?;
        let mut file = d.find(DESKS).await?;
        if !nullish(&previous) && previous != get(&file, "id") {
            return Err(err(
                "Arquivo removido ou substituído no Drive. Projetos locais preservados.",
            ));
        }
        let remote = if file.is_truthy() {
            let raw = d.read(&file, "lume-desks-1").await?;
            wait(&d.host, "decompress", &[&raw]).await?
        } else {
            JsValue::UNDEFINED
        };
        let plan = wait(&d.host, "deskPlan", &[&suffix, &remote]).await?;
        if truth(&plan, "changed") {
            wait(&plan, "verify", &[]).await?;
            d.write(&get(&plan, "data"), &file, DESKS).await?;
            // A concurrent first upload can leave duplicate names. Do not
            // acknowledge either one as our base until the ID is unambiguous.
            if !file.is_truthy() {
                file = d.find(DESKS).await?;
                if !file.is_truthy() {
                    return Err(err(CONFLICT));
                }
            }
        }
        if file.is_truthy() && nullish(&previous) {
            call(&self.store, "setItem", &[&key, &get(&file, "id")])?;
        }
        wait(&plan, "commit", &[]).await?;
        let copies = num(&get(&self.plan, "copies")).unwrap_or_default()
            + num(&get(&plan, "copies")).unwrap_or_default();
        put(&self.plan, "copies", copies);
        Ok((file, plan))
    }

    async fn finish(self) -> Output {
        let changes = get(&self.plan, "changes");
        self.notify(&changes).await?;
        let mut warning = String::new();
        let mut wrote = truth(&self.plan, "upload");
        let mut profile = JsValue::UNDEFINED;
        let mut desks = JsValue::UNDEFINED;
        let mut desk_imports = 0.into();
        let mut changed = false;
        if self.store.is_truthy() {
            match self.profile().await {
                Ok((file, uploaded, missing, updated)) => {
                    changed = updated;
                    profile = file;
                    wrote |= uploaded;
                    if missing {
                        warning="Faltam documentos de VCS. Sincronize o aparelho onde foram adicionados.".into()
                    }
                }
                Err(error) => {
                    let message = call(&self.d.host, "message", &[&error])?;
                    warning = format!(
                        "Histórico salvo. Perfil ou documentos pendentes. {}",
                        string(&message)
                    );
                }
            }
            match self.desks().await {
                Ok((file, plan)) => {
                    desks = file;
                    wrote |= truth(&plan, "changed");
                    desk_imports = get(&plan, "imports");
                    // Leave the probe stamp unset so the next cycle retries
                    // even when the remote version has not changed.
                    if truth(&plan, "pending") {
                        if !warning.is_empty() {
                            warning.push(' ');
                        }
                        warning.push_str("Work ou Code em uso. A atualização pendente será retomada automaticamente.");
                    }
                }
                Err(error) => {
                    let message = call(&self.d.host, "message", &[&error])?;
                    if !warning.is_empty() {
                        warning.push(' ');
                    }
                    warning.push_str("Work e Code pendentes. ");
                    warning.push_str(&string(&message));
                }
            }
        }
        let account = &self.d.account;
        let mut json_writes = None;
        if truth(account, "exports") || get(account, "jsonCopies") == true {
            match self.d.exports(&self.plan, &self.reader).await {
                Ok(written) => json_writes = written,
                Err(_) => warning.push_str(" Histórico sincronizado. Cópias pendentes. Confira as permissões e se a pasta Lume é privada."),
            }
        }
        // A post-write probe must read back the new server versions.
        if self.store.is_truthy() && !wrote && warning.is_empty() {
            let stamp = obj(&[
                ("id", get(account, "id")),
                ("history", self.history),
                ("profile", profile),
                ("desks", desks),
            ]);
            call(&get(&self.d.host, "lastRead"), "set", &[account, &stamp])?;
        }
        Ok(obj(&[
            ("profileChanged", changed.into()),
            ("deskImports", desk_imports),
            ("changes", changes),
            ("copies", get(&self.plan, "copies")),
            ("warning", warning.into()),
            ("jsonWrites", json_writes.into()),
            ("count", arr(&self.plan, "chats").length().into()),
            ("code", self.code),
        ]))
    }
}

#[wasm_bindgen]
pub async fn sync_drive(
    host: JsValue,
    db: JsValue,
    account: JsValue,
    store: JsValue,
    receive: JsValue,
) -> Output {
    let d = Drive::new(host, account);
    if !truth(&d.account, "id") || field(&db, "suffix") != d.suffix() {
        return Err(err("Conta diferente da conversa atual."));
    }
    call(&get(&d.host, "lastRead"), "delete", &[&d.account])?;
    d.verify().await?;
    let history = d.find(HISTORY).await?;
    if !history.is_truthy() {
        return Err(err(
            "Histórico remoto removido. Reconecte a conta para inicializar.",
        ));
    }
    let data = d.read(&history, "lume-v1").await?;
    let job = obj(&[
        ("suffix", get(&db, "suffix")),
        ("file", history.clone()),
        ("data", data),
    ]);
    let delta = wait(&d.host, "historyPlan", &[&db, &job]).await?;
    let plan = get(&delta, "plan");
    let local = get(&delta, "local");
    let packed = get(&delta, "packed");
    if packed.is_truthy() {
        d.write(&packed, &history, HISTORY).await?
    }
    let id = get(&history, "id");
    let changes = get(&plan, "changes");
    let applied = wait(
        &db,
        "applyCloud",
        &[&local, &changes, &get(&plan, "next"), &id],
    )
    .await?;
    let revisions = Map::new();
    for row in arr(&applied, "recent").iter() {
        revisions.set(&get(&row, "id"), &get(&row, "version"));
    }
    let reader = call(
        &d.host,
        "reader",
        &[&db, &changes, &get(&delta, "legacy"), &revisions],
    )?;
    let code = wait(&d.host, "historyCode", &[&id]).await?;
    Cycle {
        d,
        db,
        store,
        receive,
        local,
        plan,
        applied,
        reader,
        code,
        history,
    }
    .finish()
    .await
}

#[wasm_bindgen]
pub async fn read_revision(
    db: JsValue,
    changes: Map,
    legacy: Map,
    revisions: Map,
    id: JsValue,
) -> Output {
    for map in [changes, legacy] {
        let item = map.get(&id);
        if !nullish(&item) {
            return Ok(item);
        }
    }
    wait(&db, "syncedChat", &[&id, &revisions.get(&id)]).await
}
