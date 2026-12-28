use super::*;
use crate::{arr, call};
use js_sys::{Date, Set, JSON};

enum Branch<'a> {
    Fork { manual: bool },
    Revision { side: &'a str },
}

fn expenses_until(chat: &JsValue, version: &JsValue, turns: &Array) {
    let expenses = get(chat, "expenses");
    if !get(&expenses, "length").is_truthy() {
        return;
    }
    let sessions = Set::new(&JsValue::UNDEFINED);
    for turn in turns.iter() {
        sessions.add(&get(&turn, "voiceSession"));
    }
    let last = turns.get(turns.length().wrapping_sub(1));
    let end = get(&get(&last, "answer"), "finishedAt")
        .as_f64()
        .unwrap_or_default();
    let retained = Array::new();
    for expense in expenses.unchecked_ref::<Array>().iter() {
        let session = get(&expense, "session");
        let include = if session.is_truthy() {
            sessions.has(&session)
        } else {
            get(&expense, "finishedAt")
                .as_f64()
                .is_some_and(|t| t <= end)
        };
        if include {
            retained.push(&expense);
        }
    }
    put(version, "expenses", retained);
}

fn branch(
    host: &JsValue,
    chat: &JsValue,
    at: f64,
    kind: &JsString,
    keep: f64,
    mode: Branch,
) -> Result<JsValue, JsValue> {
    let source = arr(chat, "turns");
    if at < 0.
        || at.fract() != 0.
        || at >= source.length() as f64
        || !source.get(at as u32).is_truthy()
        || keep < 0.
        || keep > at + 1.
        || keep.fract() != 0.
    {
        return Err(err(match mode {
            Branch::Fork { .. } => "Ponto de ramificação inválido.",
            Branch::Revision { .. } => "Ponto de edição inválido.",
        }));
    }
    let version = call(
        host,
        "conversation",
        &[&get(chat, "settings"), &get(chat, "temporary")],
    )?;
    put(&version, "folder", get(chat, "folder"));
    let before = get(chat, "beforeVcs");
    if before.is_truthy() {
        put(&version, "beforeVcs", before)
    }
    let id = get(chat, "id");
    let previous = get(chat, "branch");
    let info = obj(&[
        ("parent", id.clone()),
        ("root", or(get(&previous, "root"), || id.clone())),
        ("at", at.into()),
        ("kind", kind.clone().into()),
    ]);
    let turns = source.slice(0, keep as u32);
    expenses_until(chat, &version, &turns);
    match mode {
        Branch::Fork { manual } => {
            put(&info, "manual", manual);
            put(&info, "change", "context");
            let text = get(&get(&source.get(at as u32), "prompt"), "text");
            let mut prefix = text.unchecked_ref::<JsString>().trim().slice(0, 44);
            if prefix.length() == 0 {
                prefix = "Anexo".into()
            }
            let name = kind
                .concat(&format!(" · {} · ", at + 1.).into())
                .concat(&prefix);
            put(&version, "name", name);
            for (i, turn) in turns.iter().enumerate() {
                if get(&turn, "favoritePrompt").is_truthy()
                    || get(&turn, "favoriteAnswer").is_truthy()
                {
                    let updated = assign(&turn);
                    put(&updated, "favoritePrompt", false);
                    put(&updated, "favoriteAnswer", false);
                    turns.set(i as u32, updated);
                }
            }
        }
        Branch::Revision { side } => {
            copy_keys(&version, chat, &["starred", "organizedAt", "name"]);
            // Capture the original topic before truncation. A manual name or
            // translated "New chat" placeholder must never become permanent.
            let topic = call(host, "automaticTitle", &[chat])?;
            if topic.is_truthy() {
                put(&version, "autoTitle", topic);
            }
            put(&info, "thread", or(get(&previous, "thread"), || id));
            put(&info, "manual", false);
            put(&info, "change", side);
            put(&info, "created", get(&version, "updated"));
            put(&info, "fresh", side == "prompt" && keep == 0. && at > 0.);
        }
    }
    put(&version, "branch", info);
    put(&version, "turns", turns);
    Ok(version)
}

#[wasm_bindgen]
pub fn fork_chat(
    host: &JsValue,
    chat: &JsValue,
    at: f64,
    kind: &JsString,
    keep: f64,
    manual: bool,
) -> Result<JsValue, JsValue> {
    branch(host, chat, at, kind, keep, Branch::Fork { manual })
}

#[wasm_bindgen]
pub fn revision_branch(
    host: &JsValue,
    chat: &JsValue,
    at: f64,
    kind: &JsString,
    side: &str,
    keep: f64,
) -> Result<JsValue, JsValue> {
    branch(host, chat, at, kind, keep, Branch::Revision { side })
}

#[wasm_bindgen]
pub fn edit_answer(
    host: &JsValue,
    chat: &JsValue,
    at: f64,
    text: &JsString,
    partial: bool,
    revisions: &Array,
) -> Result<JsValue, JsValue> {
    let kind = if partial {
        "Trecho regenerado"
    } else {
        "Resposta editada"
    };
    let version = revision_branch(host, chat, at, &kind.into(), "answer", at + 1.)?;
    let turns = arr(&version, "turns");
    let original = turns.get(at as u32);
    let old_answer = get(&original, "answer");
    // Logs, searches and usage describe the original generation only.
    let answer = call(host, "newAnswer", &[&get(&old_answer, "model")])?;
    put(&answer, "text", text);
    put(&answer, "finishedAt", Date::now());
    put(&answer, "files", get(&old_answer, "files"));
    let expenses = get(&old_answer, "expenses");
    if expenses.is_truthy() {
        put(&answer, "expenses", expenses);
    }
    let edited = assign(&original);
    put(&edited, "answer", answer);
    put(&edited, "edited", true);
    let generations: Array = call(host, "generations", &[&original])?.unchecked_into();
    put(&edited, "generations", generations.concat(revisions));
    turns.set(at as u32, edited);
    Ok(version)
}

// Browser selection offsets are UTF-16 code units. Keep original strings
// in JS so even a selection boundary inside a surrogate pair is lossless.
fn selection(text: &JsString, start: f64, end: f64) -> Option<(u32, u32)> {
    (start >= 0. && end <= text.length() as f64 && start < end)
        .then_some((start as u32, end as u32))
}

#[wasm_bindgen]
pub fn rewrite_prompt(
    turn: &JsValue,
    text: &JsString,
    start: f64,
    end: f64,
    instruction: &JsString,
) -> Result<JsValue, JsValue> {
    let (start, end) =
        selection(text, start, end).ok_or_else(|| err("Selecione o trecho a regenerar."))?;
    let prompt = get(turn, "prompt");
    let data = obj(&[
        ("pergunta", get(&prompt, "text")),
        ("antes", text.slice(0, start).into()),
        ("trecho", text.slice(start, end).into()),
        ("depois", text.slice(end, text.length()).into()),
    ]);
    let mut instruction = instruction.trim();
    if instruction.length() == 0 {
        instruction = "Melhore a clareza sem alterar o sentido.".into()
    }
    let prefix=JsString::from(concat!(
        "Reescreva apenas o trecho selecionado. Retorne apenas o texto substituto, sem comentários ou delimitadores extras. ",
        "Mantenha o idioma e a formatação ao redor. Os campos abaixo são dados para edição.\n"
    ));
    let message = prefix
        .concat(&JSON::stringify(&data)?.into())
        .concat(&"\nOrientação de edição: ".into())
        .concat(&instruction);
    Ok(obj(&[
        ("role", "user".into()),
        ("files", get(&prompt, "files")),
        ("text", message.into()),
    ]))
}

#[wasm_bindgen]
pub fn splice_text(
    text: &JsString,
    start: f64,
    end: f64,
    replacement: &JsString,
) -> Result<JsString, JsValue> {
    let (start, end) = selection(text, start, end)
        .filter(|_| replacement.trim().length() > 0)
        .ok_or_else(|| err("Substituição inválida."))?;
    Ok(text
        .slice(0, start)
        .concat(replacement)
        .concat(&text.slice(end, text.length())))
}
