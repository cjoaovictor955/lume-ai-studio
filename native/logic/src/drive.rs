//! The Drive protocol runs in Rust. The host supplies transport, OAuth,
//! WebCrypto, compression and browser-specific storage primitives.
use super::*;
use js_sys::{Map, Set, JSON};
mod clock;
mod cycle;
mod documents;
mod envelope;
mod exports;

type Output = Result<JsValue, JsValue>;
const HISTORY: &str = "lume-v1.enc";
const PROFILE: &str = "lume-profile-1.enc";
const DESKS: &str = "lume-desks-1.enc";
const CONFLICT: &str = "Houve outra alteração. Sincronize novamente.";
const IDENTITY: &str = "/drive/v3/about?fields=user(permissionId,emailAddress)";
const UPLOAD: &str = "/upload/drive/v3/files";
const FILES: &str = "/drive/v3/files";

fn string(x: &JsValue) -> String {
    x.as_string().unwrap_or_default()
}
fn field(x: &JsValue, k: &str) -> String {
    string(&get(x, k))
}
fn truth(x: &JsValue, k: &str) -> bool {
    get(x, k).is_truthy()
}
fn is_id(x: &str) -> bool {
    !x.is_empty()
        && x.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn same(a: &JsValue, b: &JsValue) -> bool {
    get(a, "id") == get(b, "id") && get(a, "version") == get(b, "version")
}
fn num(x: &JsValue) -> Option<f64> {
    x.as_f64()
        .or_else(|| x.as_string()?.parse::<f64>().ok())
        .filter(|n| n.is_finite())
}
fn assoc(target: &JsValue, key: &JsValue) -> Output {
    Reflect::get(target, key)
}
fn post(body: JsValue) -> JsValue {
    obj(&[("method", "POST".into()), ("body", body)])
}

struct Drive {
    host: JsValue,
    account: JsValue,
}
impl Drive {
    fn new(host: JsValue, account: JsValue) -> Self {
        Self { host, account }
    }
    fn suffix(&self) -> String {
        format!(".{}", field(&self.account, "id"))
    }
    async fn request(&self, path: &str, options: &JsValue) -> Output {
        let token = get(&self.account, "token");
        let res = wait(&self.host, "request", &[&token, &path.into(), options])
            .await
            .map_err(|_| err("Drive indisponível. O histórico local continua disponível."))?;
        if truth(&res, "ok") {
            return Ok(res);
        }
        let status = get(&res, "status").as_f64().unwrap_or_default() as u32;
        if status == 401 && get(&self.account, "token") == token {
            put(&self.account, "expires", 0)
        }
        Err(err(match status {
            409 | 412 => CONFLICT,
            401 | 403 => "Confira a permissão do Google Drive e reconecte sua conta.",
            _ => "Não foi possível sincronizar com o Drive. Tente novamente mais tarde.",
        }))
    }
    async fn json(&self, path: &str, options: &JsValue) -> Output {
        wait(&self.request(path, options).await?, "json", &[]).await
    }
    async fn files(&self, params: &JsValue) -> Output {
        let query = call(&self.host, "query", &[params])?;
        self.json(&format!("{FILES}?{}", string(&query)), &JsValue::UNDEFINED)
            .await
    }
    async fn find(&self, name: &str) -> Output {
        let data = self
            .files(&obj(&[
                ("spaces", "appDataFolder".into()),
                ("q", format!("name='{name}' and trashed=false").into()),
                ("fields", "files(id,size,version),nextPageToken".into()),
            ]))
            .await?;
        let files = get(&data, "files");
        if !Array::is_array(&files)
            || files.unchecked_ref::<Array>().length() > 1
            || truth(&data, "nextPageToken")
        {
            return Err(err(
                "Resultado ambíguo no Drive. Nenhum arquivo foi substituído.",
            ));
        }
        let list = files.unchecked_into::<Array>();
        if list.length() == 0 {
            return Ok(JsValue::UNDEFINED);
        }
        let file = list.get(0);
        let version = field(&file, "version");
        let size = num(&get(&file, "size"));
        if !is_id(&field(&file, "id"))
            || version.is_empty()
            || !version.bytes().all(|b| b.is_ascii_digit())
            || !size.is_some_and(|n| {
                n >= 0.
                    && n.fract() == 0.
                    && n <= get(&self.host, "maxFile").as_f64().unwrap_or_default()
            })
        {
            return Err(err("Arquivo de histórico inválido ou maior que 16 MiB."));
        }
        Ok(copy_fields(&file, &["id", "version"]))
    }
    async fn verify(&self) -> Result<(), JsValue> {
        let pass = text_len(&get(&self.account, "pass"));
        if (1..12).contains(&pass) {
            return Err(err("Use pelo menos 12 caracteres na senha."));
        }
        let can_refresh = truth(&self.account, "id")
            && !truth(&self.account, "web")
            && num(&get(&self.account, "expires")).is_some_and(|t| t > js_sys::Date::now());
        wait(&self.host, "renew", &[&self.account]).await?;
        let mut res = self.request(IDENTITY, &JsValue::UNDEFINED).await;
        // Only an identity read is retried, never a write.
        if res.is_err() && can_refresh && get(&self.account, "expires") == 0 {
            wait(&self.host, "renew", &[&self.account]).await?;
            res = self.request(IDENTITY, &JsValue::UNDEFINED).await;
        }
        let user = get(&wait(&res?, "json", &[]).await?, "user");
        let id = get(&user, "permissionId");
        if !is_id(&string(&id)) || (truth(&self.account, "id") && id != get(&self.account, "id")) {
            return Err(err("Conta Google diferente. Reconecte a conta original."));
        }
        put(&self.account, "id", id);
        put(&self.account, "email", get(&user, "emailAddress"));
        Ok(())
    }
    async fn read(&self, file: &JsValue, domain: &str) -> Output {
        let res = self
            .request(
                &format!("{FILES}/{}?alt=media", field(file, "id")),
                &JsValue::UNDEFINED,
            )
            .await?;
        let etag = call(&get(&res, "headers"), "get", &[&"ETag".into()])?;
        if etag.is_truthy() {
            put(file, "etag", etag)
        }
        let bytes = wait(&res, "arrayBuffer", &[]).await?;
        self.open(&bytes, domain).await
    }
    async fn write(&self, data: &JsValue, file: &JsValue, name: &str) -> Result<(), JsValue> {
        let domain = match name {
            PROFILE => "lume-profile-1",
            DESKS => "lume-desks-1",
            HISTORY => "lume-v1",
            other => other,
        };
        let buffer = if data.is_instance_of::<js_sys::ArrayBuffer>() {
            data.clone()
        } else {
            wait(&self.host, "compress", &[data]).await?
        };
        let body = self.seal(&buffer, domain).await?;
        let now = self.find(name).await?;
        if !same(&now, file) {
            return Err(err(CONFLICT));
        }
        if file.is_truthy() {
            let headers = obj(&[]);
            if truth(file, "etag") {
                put(&headers, "If-Match", get(file, "etag"))
            }
            let opts = obj(&[
                ("method", "PATCH".into()),
                ("body", body),
                ("headers", headers),
            ]);
            self.request(
                &format!("{UPLOAD}/{}?uploadType=media", field(file, "id")),
                &opts,
            )
            .await?;
        } else {
            let meta = obj(&[
                ("name", name.into()),
                ("parents", Array::of1(&"appDataFolder".into()).into()),
            ]);
            let payload = call(&self.host, "multipart", &[&meta, &body])?;
            self.request(&format!("{UPLOAD}?uploadType=multipart"), &post(payload))
                .await?;
        }
        Ok(())
    }
    async fn changed(&self) -> Result<bool, JsValue> {
        let last = call(&get(&self.host, "lastRead"), "get", &[&self.account])?;
        if nullish(&last)
            || get(&last, "id") != get(&self.account, "id")
            || get(&self.account, "expires").as_f64().unwrap_or_default() <= js_sys::Date::now()
        {
            return Ok(true);
        }
        Ok(!same(&self.find(HISTORY).await?, &get(&last, "history"))
            || !same(&self.find(PROFILE).await?, &get(&last, "profile"))
            || !same(&self.find(DESKS).await?, &get(&last, "desks")))
    }
}
#[wasm_bindgen]
pub async fn remote_changed(host: JsValue, account: JsValue) -> Result<bool, JsValue> {
    let d = Drive::new(host, account);
    match d.changed().await {
        Err(_) if get(&d.account, "expires") == 0 => Ok(true),
        result => result,
    }
}
#[wasm_bindgen]
pub async fn verify_drive(host: JsValue, account: JsValue) -> Result<(), JsValue> {
    Drive::new(host, account).verify().await
}

#[wasm_bindgen]
pub async fn connect_drive(host: JsValue, account: JsValue) -> Output {
    let d = Drive::new(host, account);
    d.verify().await?;
    let file = d.find(HISTORY).await?;
    if file.is_truthy() {
        let payload = d.read(&file, "lume-v1").await?;
        wait(&d.host, "unpack", &[&payload]).await?;
    } else {
        d.write(&Array::new(), &file, HISTORY).await?
    }
    Ok(d.account)
}
