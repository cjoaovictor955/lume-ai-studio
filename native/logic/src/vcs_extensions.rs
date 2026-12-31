//! Local VCS revisions, permission boundaries, declarative plugins and MCP catalog checks.
use crate::{assign, copy_fields, err, get, nullish, obj, put};
use js_sys::{Array, Function, JsString, Number, Object, Reflect, RegExp, Set};
use wasm_bindgen::prelude::*;

// Never turn a damaged reference list into an empty list. All identifiers
// must be known before we can conclude that a document has no other owner.
fn checked_docs(value: &JsValue) -> Result<&Array, JsValue> {
    if !Array::is_array(value) {
        return Err(js_sys::TypeError::new("Lista de documentos inválida.").into());
    }
    let docs = value.unchecked_ref::<Array>();
    if docs.iter().any(|doc| {
        let id = get(&doc, "id");
        !id.is_string() || !id.is_truthy()
    }) {
        return Err(js_sys::TypeError::new("Referência de documento inválida.").into());
    }
    Ok(docs)
}

#[wasm_bindgen]
pub fn vcs_agent_settings(agent: &JsValue, restored: &JsValue) -> Result<JsValue, JsValue> {
    let settings = assign(restored);
    let vcs = copy_fields(agent, &["id", "name", "locked"]);
    put(&vcs, "automatic", get(agent, "automatic") == JsValue::TRUE);
    put(
        &vcs,
        "retrieve",
        get(agent, "retrieve") == JsValue::TRUE && checked_docs(&get(agent, "docs"))?.length() > 0,
    );
    put(&settings, "vcs", vcs);
    Ok(settings)
}

#[wasm_bindgen]
pub fn vcs_duplicate_agent(
    source: &JsValue,
    restored: &JsValue,
    id: JsValue,
    name: JsValue,
) -> Result<JsValue, JsValue> {
    // Documents are immutable references. Grants belong to the original identity.
    let settings = assign(restored);
    for key in ["vcs", "reuseCode"] {
        if !Reflect::delete_property(settings.unchecked_ref::<Object>(), &key.into())? {
            return Err(err("Falha ao remover permissão do VCS."));
        }
    }
    for key in ["web", "code", "image"] {
        put(&settings, key, false);
    }
    let copy = obj(&[
        ("id", id),
        ("name", name),
        ("description", get(source, "description")),
        ("locked", get(source, "locked")),
        ("settings", settings),
    ]);
    for key in ["actionLimit", "roundLimit", "retrieve", "matchesOnly"] {
        put(&copy, key, get(source, key));
    }
    for key in ["automatic", "automate", "deep"] {
        put(&copy, key, false);
    }
    let starters = get(source, "starters");
    put(
        &copy,
        "starters",
        if nullish(&starters) {
            JsValue::UNDEFINED
        } else {
            starters.unchecked_ref::<Array>().slice_from(0).into()
        },
    );
    let docs = Array::new();
    for doc in checked_docs(&get(source, "docs"))?.iter() {
        docs.push(&copy_fields(&doc, &["id", "name", "size"]));
    }
    put(&copy, "docs", docs);
    Ok(copy)
}

#[wasm_bindgen]
pub fn vcs_unused_docs(previous: &JsValue, remaining: &JsValue) -> Result<Array, JsValue> {
    let previous = checked_docs(previous)?;
    if !Array::is_array(remaining) {
        return Err(js_sys::TypeError::new("Biblioteca inválida.").into());
    }
    let keep = Set::new(&JsValue::UNDEFINED);
    for agent in remaining.unchecked_ref::<Array>().iter() {
        for doc in checked_docs(&get(&agent, "docs"))?.iter() {
            keep.add(&get(&doc, "id"));
        }
    }
    let unused = Array::new();
    for doc in previous.iter() {
        if !keep.has(&get(&doc, "id")) {
            unused.push(&doc);
        }
    }
    Ok(unused)
}

#[wasm_bindgen]
pub fn vcs_revisions(stored: &JsValue, edit: &JsValue, archived: f64, limit: u32) -> JsValue {
    let rows = if nullish(stored) {
        Array::new()
    } else if Array::is_array(stored) {
        stored.unchecked_ref::<Array>().clone()
    } else {
        return JsValue::UNDEFINED;
    };
    let previous = get(edit, "previous");
    let current = get(edit, "current");
    let changed = previous != current;
    let next = Array::new();
    if changed {
        next.push(&obj(&[
            ("archived", archived.into()),
            ("system", previous.clone()),
        ]));
    }
    // Validate the whole stored history, including rows that will be trimmed.
    for row in rows.iter() {
        let system = get(&row, "system");
        if !system.is_string() || !Number::is_safe_integer(&get(&row, "archived")) {
            return JsValue::UNDEFINED;
        }
        if changed && system != previous && system != current && next.length() < limit {
            next.push(&row);
        }
    }
    if changed {
        next.into()
    } else {
        rows.into()
    }
}

fn nonblank(value: &JsValue) -> bool {
    value.is_string() && value.unchecked_ref::<JsString>().trim().length() > 0
}

fn transform_lines(output: &JsString, step: &JsValue, newline: &RegExp) -> JsString {
    let lines = output.split_by_pattern(newline);
    if step == "sort" {
        return lines.sort().join("\n");
    }
    if step == "unique" {
        return Array::from(&Set::new(&lines)).join("\n");
    }
    let result = Array::new();
    let number = step == "number";
    for (i, line) in lines.iter().enumerate() {
        if number {
            result.push(&JsString::from(format!("{}. ", i + 1)).concat(&line));
        } else {
            let trimmed = line.unchecked_ref::<JsString>().trim();
            if trimmed.length() > 0 {
                result.push(&trimmed);
            }
        }
    }
    result.join("\n")
}

#[wasm_bindgen]
pub fn vcs_tool(
    manifest: &JsValue,
    draft: JsString,
    apply_template: &Function,
) -> Result<JsValue, JsValue> {
    let name = get(manifest, "name");
    let steps = get(manifest, "steps");
    if !nonblank(&name) || !Array::is_array(&steps) || steps.unchecked_ref::<Array>().length() == 0
    {
        return Err(err("Informe name e steps no JSON."));
    }
    let newline = RegExp::new(r"\r\n?|\n", "");
    let mut output = draft;
    for step in steps.unchecked_ref::<Array>().iter() {
        output = if step == "trim" {
            output.trim()
        } else if step == "compact" || step == "number" || step == "sort" || step == "unique" {
            transform_lines(&output, &step, &newline)
        } else if step == "uppercase" {
            output.to_upper_case()
        } else if step == "lowercase" {
            output.to_lower_case()
        } else {
            let template = get(&step, "template");
            if !template.is_string()
                || template
                    .unchecked_ref::<JsString>()
                    .split_limit("{{rascunho}}", 3)
                    .length()
                    > 2
            {
                return Err(err("Etapa de plugin desconhecida."));
            }
            apply_template
                .call2(&JsValue::UNDEFINED, &template, &output)?
                .unchecked_into::<JsString>()
        };
    }
    Ok(obj(&[("name", name), ("output", output.into())]))
}

#[wasm_bindgen]
pub fn vcs_artifacts(answers: &Array) -> Result<Array, JsValue> {
    let blocks = RegExp::new(r"^\x60{3}([^\n]*)\n([\s\S]*?)^\x60{3}[ \t]*\r?$", "gm");
    let result = Array::new();
    for (i, answer) in answers.iter().enumerate() {
        let number = i + 1;
        result.push(&obj(&[
            ("name", format!("Resposta {number}").into()),
            ("text", answer.clone()),
        ]));
        for (j, entry) in answer
            .unchecked_ref::<JsString>()
            .match_all(&blocks)
            .into_iter()
            .enumerate()
        {
            let groups = entry?.unchecked_into::<Array>();
            let lang = groups.get(1).unchecked_ref::<JsString>().trim();
            let label = if lang.length() == 0 {
                JsString::from("Código")
            } else {
                lang
            };
            let name = label.concat(&format!(" · {number}.{}", j + 1).into());
            result.push(&obj(&[("name", name.into()), ("text", groups.get(2))]));
        }
    }
    Ok(result.reverse())
}

fn object(value: &JsValue) -> bool {
    value.is_object() && !Array::is_array(value)
}

fn check_budget(response: f64, catalog: f64) -> Result<(), &'static str> {
    const MAX: f64 = 4_194_304.;
    if catalog > MAX {
        Err("Catálogo MCP acima de 4 MiB.")
    } else if response > MAX {
        Err("Resposta MCP acima de 4 MiB.")
    } else {
        Ok(())
    }
}

#[wasm_bindgen]
pub fn vcs_mcp_budget(response: f64, catalog: f64) -> Result<(), JsValue> {
    check_budget(response, catalog).map_err(err)
}

#[wasm_bindgen]
pub fn vcs_mcp_response(data: &JsValue, id: &JsValue) -> Result<JsValue, JsValue> {
    if get(data, "id") != *id || get(data, "jsonrpc") != "2.0" {
        return Ok(JsValue::UNDEFINED);
    }
    let result = get(data, "result");
    if get(data, "error").is_truthy() || !result.is_truthy() {
        return Err(err("O servidor MCP rejeitou a solicitação."));
    }
    Ok(result)
}

#[wasm_bindgen]
pub fn vcs_mcp_protocol(init: &JsValue) -> Result<JsValue, JsValue> {
    let version = get(init, "protocolVersion");
    if ["2025-11-25", "2025-06-18", "2025-03-26"]
        .iter()
        .any(|v| version == *v)
    {
        Ok(version)
    } else {
        Err(err("Versão MCP incompatível."))
    }
}

#[wasm_bindgen]
pub fn vcs_mcp_page(
    page: &JsValue,
    tools: &Array,
    names: &Set,
    cursors: &Set,
) -> Result<JsValue, JsValue> {
    let entries = get(page, "tools");
    if !Array::is_array(&entries) {
        return Err(err("Lista MCP inválida."));
    }
    for entry in entries.unchecked_ref::<Array>().iter() {
        let name = get(&entry, "name");
        let description = get(&entry, "description");
        if !nonblank(&name)
            || !object(&get(&entry, "inputSchema"))
            || (!nullish(&description) && !description.is_string())
        {
            return Err(err("Lista MCP inválida."));
        }
        if names.has(&name) {
            return Err(err("Nome MCP duplicado."));
        }
        names.add(&name);
        // Authorization compares the exact original schema and annotations.
        tools.push(&entry);
    }
    let next = get(page, "nextCursor");
    if nullish(&next) {
        return Ok(JsValue::UNDEFINED);
    }
    if !next.is_string() || !next.is_truthy() || cursors.has(&next) {
        return Err(err("Cursor MCP inválido ou repetido."));
    }
    if cursors.size() >= 31 {
        return Err(err("Catálogo MCP acima de 32 páginas."));
    }
    cursors.add(&next);
    Ok(next)
}

#[wasm_bindgen]
pub fn vcs_mcp_call(
    names: &Set,
    name: &JsValue,
    args: &JsValue,
    parse: &Function,
) -> Result<JsValue, JsValue> {
    if !names.has(name) {
        return Err(err("Ferramenta ausente no catálogo MCP."));
    }
    let input = parse.call1(&JsValue::UNDEFINED, args)?;
    if !object(&input) {
        return Err(err("Use um objeto JSON."));
    }
    Ok(obj(&[("name", name.clone()), ("arguments", input)]))
}

#[wasm_bindgen]
pub fn vcs_mcp_content(result: &JsValue) -> Result<JsValue, JsValue> {
    if get(result, "isError").is_truthy() {
        return Err(err("A ferramenta reportou erro."));
    }
    for key in ["structuredContent", "content"] {
        let value = get(result, key);
        if !nullish(&value) {
            return Ok(value);
        }
    }
    Ok(result.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_budget_includes_previous_pages_and_takes_precedence() {
        assert_eq!(check_budget(4_194_304., 4_194_304.), Ok(()));
        assert_eq!(
            check_budget(1., 4_194_305.),
            Err("Catálogo MCP acima de 4 MiB.")
        );
        assert_eq!(
            check_budget(4_194_305., 4_194_305.),
            Err("Catálogo MCP acima de 4 MiB.")
        );
        assert_eq!(
            check_budget(4_194_305., 0.),
            Err("Resposta MCP acima de 4 MiB.")
        );
    }
}
