//! The private file format is unchanged. Keep keys and cryptographic
//! operations in the browser's WebCrypto implementation.
use super::*;
use js_sys::Uint8Array;
const HEADER: &[u8] = b"LUME-GZIP-1\n";
const SALT: u32 = 16;
const NONCE: u32 = 12;
const TAG: u32 = 16;

impl Drive {
    fn associated_data(&self, domain: &str) -> JsValue {
        format!("{domain}:{}", field(&self.account, "id")).into()
    }
    pub(super) async fn seal(&self, content: &JsValue, domain: &str) -> Output {
        let parts = Array::new();
        let pass = get(&self.account, "pass");
        if !pass.is_truthy() {
            parts.push(&Uint8Array::from(HEADER));
            parts.push(content);
        } else {
            let salt = call(&self.host, "random", &[&SALT.into()])?;
            let nonce = call(&self.host, "random", &[&NONCE.into()])?;
            let data = wait(
                &self.host,
                "encrypt",
                &[&pass, &salt, &nonce, &self.associated_data(domain), content],
            )
            .await?;
            parts.push(&salt);
            parts.push(&nonce);
            parts.push(&data);
        }
        call(
            &self.host,
            "blob",
            &[&parts, &"application/octet-stream".into()],
        )
    }

    pub(super) async fn open(&self, content: &JsValue, domain: &str) -> Output {
        let bytes = Uint8Array::new(content);
        let size = bytes.length();
        if size < 22 || f64::from(size) > get(&self.host, "maxFile").as_f64().unwrap_or_default() {
            return Err(err("Arquivo de histórico inválido."));
        }
        let pass = get(&self.account, "pass");
        if HEADER
            .iter()
            .enumerate()
            .all(|(i, b)| bytes.get_index(i as u32) == *b)
        {
            if pass.is_truthy() {
                return Err(err("Este histórico usa apenas o login do Google. Desative a senha extra para entrar."));
            }
            return Ok(bytes.slice(HEADER.len() as u32, size).buffer().into());
        }
        if !pass.is_truthy() {
            return Err(err(
                "Este histórico tem senha extra. Informe a senha em Mais opções.",
            ));
        }
        let damaged = || err("Senha de sincronização incorreta ou histórico danificado.");
        if size < SALT + NONCE + TAG {
            return Err(damaged());
        }
        let salt = bytes.subarray(0, SALT);
        let nonce = bytes.subarray(SALT, SALT + NONCE);
        let data = bytes.subarray(SALT + NONCE, size);
        wait(
            &self.host,
            "decrypt",
            &[&pass, &salt, &nonce, &self.associated_data(domain), &data],
        )
        .await
        .map_err(|_| damaged())
    }
}
