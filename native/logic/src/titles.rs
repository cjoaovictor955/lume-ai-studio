//! Pick a stable subject from bounded user text, without reading replies,
//! system instructions, or the contents of attachments.
use js_sys::{Array, JsString, RegExp};
use wasm_bindgen::prelude::*;

thread_local! {
    static OMIT: RegExp = RegExp::new(
        r"~~~[\s\S]*?(?:~~~|(?![\s\S]))|\x60{3}[\s\S]*?(?:\x60{3}|(?![\s\S]))|^[ \t]*>.*$|https?://\S+|(?:sk-|gsk_|ghp_|github_pat_)\S{8,}|[\x00-\x09\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]",
        "gim");
    static INTRO: RegExp = RegExp::new(
        r"^(?:(?:oi|ol[áa]|bom dia|boa (?:tarde|noite)|e a[ií]|hey|hello|hi|hola|por favor|please|obrigad[oa]|tudo bem|como vai|sim|ok|claro|beleza|cara)(?=[!?,. :\s-]|$)[!?,. :\s-]*)+", "iu");
    static REQUEST: RegExp = RegExp::new(
        r"^(?:(?:eu )?(?:quero|preciso|gostaria)(?: de| que)? |(?:voc[eê]|tu) |(?:seria )?poss[ií]vel |(?:ajudar|ajude|ajuda) (?:a |com )?|(?:tem como|pode|poderia|consegue|me|com|sobre|saber|can|could|you|help|with|please|puedes|podr[ií]as|ayudarme|con) )+", "iu");
    static SPACE:RegExp=RegExp::new(r"\s+", "g");
}

fn generic(value: &str) -> bool {
    matches!(
        value,
        "" | "ajuda"
            | "preciso de ajuda"
            | "ajuda com isso"
            | "mais"
            | "continue"
            | "continuar"
            | "siga"
            | "por favor"
            | "uma coisa"
            | "uma pergunta"
            | "uma dúvida"
            | "uma duvida"
            | "tenho uma dúvida"
            | "tenho uma duvida"
            | "tenho uma pergunta"
            | "o seguinte"
            | "seguinte"
            | "coisa"
            | "isso aqui por favor"
            | "isso"
            | "tudo"
            | "isso aqui"
            | "um favor"
            | "help"
            | "continue please"
            | "ayuda"
            | "gracias"
            | "thanks"
            | "thank you"
    )
}

fn headline(value: &str) -> Option<String> {
    let trim = |c: char| {
        matches!(
            c,
            ',' | ';' | ':' | '.' | '!' | '?' | '…' | '-' | '–' | '—' | '•' | ' '
        )
    };
    let value = value.trim_matches(trim);
    if generic(&value.to_lowercase()) {
        return None;
    }
    let mut iter = value.split_whitespace().peekable();
    let action = match iter.peek()?.to_lowercase().as_str() {
        "corrija" | "corrigir" | "resolva" | "conserte" => Some("Correção de "),
        "melhore" | "melhorar" | "aprimore" => Some("Melhorias em "),
        "crie" | "criar" | "faça" | "fazer" | "monte" | "implemente" | "explique" | "explicar"
        | "escreva" | "gere" | "desenvolva" | "create" | "build" | "explain" | "write" | "crea"
        | "crear" | "explica" => Some(""),
        _ => None,
    };
    if action.is_some() {
        iter.next();
        if iter.peek().is_some_and(|w| {
            matches!(
                w.to_lowercase().as_str(),
                "um" | "uma" | "o" | "a" | "os" | "as" | "an" | "the" | "un" | "una" | "el" | "la"
            )
        }) {
            iter.next();
        }
    }
    let prefix = action.unwrap_or("");
    let mut words = Vec::new();
    let mut length = prefix.chars().count();
    for word in iter.take(10) {
        if words.len() >= 3
            && matches!(
                word,
                "mas" | "porque" | "pois" | "porém" | "onde" | "quando" | "because"
            )
        {
            break;
        }
        length += word.chars().count() + usize::from(!words.is_empty());
        if length > 62 {
            break;
        }
        words.push(word);
        if words.len() >= 3 && word.ends_with([',', ':', ';']) {
            break;
        }
    }
    while words.len() > 1
        && matches!(
            words.last().copied(),
            Some(
                "a" | "de"
                    | "do"
                    | "da"
                    | "dos"
                    | "das"
                    | "com"
                    | "para"
                    | "e"
                    | "ou"
                    | "em"
                    | "the"
                    | "of"
                    | "and"
                    | "to"
                    | "no"
                    | "na"
                    | "que"
                    | "por"
                    | "um"
                    | "uma"
                    | "el"
                    | "la"
                    | "del"
                    | "y"
                    | "con"
                    | "–"
                    | "—"
                    | "-"
            )
        )
    {
        words.pop();
    }
    let content = words.join(" ");
    let content = content.trim_matches(trim);
    if !content.chars().any(char::is_alphabetic) || generic(&content.to_lowercase()) {
        return None;
    }
    let value = format!("{prefix}{content}");
    let mut chars = value.chars();
    let first = chars.next()?;
    // Keep the spelling of file names and camelCase identifiers.
    if prefix.is_empty()
        && (words[0].contains(['.', '_'])
            || first.is_lowercase() && words[0].chars().any(char::is_uppercase))
    {
        return Some(value);
    }
    Some(first.to_uppercase().chain(chars).collect())
}

#[wasm_bindgen]
pub fn chat_topic(turns: &Array) -> Option<String> {
    for index in 0..turns.length().min(5) {
        let text = crate::get(&crate::get(&turns.get(index), "prompt"), "text");
        if !text.is_string() {
            continue;
        }
        let sample = text.unchecked_ref::<JsString>().slice(0, 1800);
        let clean = OMIT.with(|pattern| sample.replace_by_pattern(pattern, " "));
        let clean = String::from(clean);
        for line in clean
            .split(['!', '?', '\n', '\r'])
            .flat_map(|s| s.split(". "))
        {
            let line = line.trim_start_matches(|c: char| {
                c.is_whitespace() || matches!(c, '#' | '*' | '-' | '•')
            });
            if line.is_empty() {
                continue;
            }
            let line = JsString::from(line.replace(['*', '\x60'], "").as_str());
            let line = SPACE.with(|p| line.replace_by_pattern(p, " "));
            let line = INTRO.with(|p| line.replace_by_pattern(p, ""));
            let line = REQUEST.with(|p| line.replace_by_pattern(p, ""));
            if let Some(title) = headline(&String::from(line)) {
                return Some(title);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::headline;
    #[test]
    fn phrases_keep_the_subject_and_boundaries() {
        assert_eq!(headline("crie um robô").as_deref(), Some("Robô"));
        assert_eq!(
            headline("resolva o erro de login").as_deref(),
            Some("Correção de erro de login")
        );
        assert_eq!(headline("explique main.rs").as_deref(), Some("main.rs"));
        assert_eq!(
            headline("C++ e Rust, como decidir").as_deref(),
            Some("C++ e Rust")
        );
        assert_eq!(headline("continue"), None);
    }
}
