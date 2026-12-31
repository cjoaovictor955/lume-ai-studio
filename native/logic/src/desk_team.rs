//! Work and Code share one preparation policy. The live model registry and
//! profile storage stay with the caller, including restoration of saved limits.
use crate::team::{budget, team_room};
use crate::{assign, call, err, get, nullish, obj, put};
use js_sys::{Array, JsString, Reflect};
use wasm_bindgen::prelude::*;

fn usable(model: &JsValue) -> bool {
    model.is_truthy()
        && !get(model, "picture").is_truthy()
        && !get(model, "unavailable").is_truthy()
}

fn matches_provider(settings: &JsValue, registry: &JsValue) -> Result<bool, JsValue> {
    let model = call(registry, "resolveModel", &[&get(settings, "model")])?;
    Ok(get(&model, "provider") == get(settings, "provider"))
}

#[wasm_bindgen]
pub fn team_member(
    id: JsValue,
    name: JsValue,
    settings: &JsValue,
    agent: &JsValue,
    registry: &JsValue,
) -> Result<JsValue, JsValue> {
    let saved = get(agent, "settings");
    let source = if nullish(&saved) { settings } else { &saved };
    let found = call(registry, "resolveModel", &[&get(source, "model")])?;
    let (window, value) = if usable(&found) && get(&found, "provider") == get(source, "provider") {
        let initial = if agent.is_truthy() {
            call(registry, "agentSettings", &[agent])?
        } else {
            let plain = assign(settings);
            put(&plain, "vcs", JsValue::UNDEFINED);
            put(&plain, "system", "");
            plain
        };
        let model = call(registry, "getModel", &[&get(&initial, "model")])?;
        let value = call(registry, "withModel", &[&model, &initial])?;
        if get(&get(&value, "promptCache"), "provider") == "gemini" {
            Reflect::delete_property(
                value.unchecked_ref::<js_sys::Object>(),
                &"promptCache".into(),
            )?;
        }
        put(&value, "image", false);
        let context = get(&model, "context");
        if nullish(&get(&value, "maxTokens")) {
            let limit = call(registry, "outputLimit", &[&model])?;
            let half = (context.as_f64().unwrap_or_default() / 2.).floor();
            put(
                &value,
                "maxTokens",
                half.min(4096.).min(limit.as_f64().unwrap_or_default()),
            );
        }
        (context, call(registry, "storedSettings", &[&value])?)
    } else {
        // Keep a missing selection editable without silently switching providers.
        (0.into(), assign(source))
    };
    Ok(obj(&[
        ("id", id),
        ("name", name),
        ("mission", "".into()),
        ("vcs", get(agent, "id")),
        ("skills", Array::new().into()),
        ("window", window),
        ("settings", value),
    ]))
}

struct Binding {
    settings: JsValue,
    agent: JsValue,
}

fn failure(messages: &JsValue, key: &str) -> JsValue {
    err(&get(messages, key)
        .as_string()
        .unwrap_or_else(|| key.to_owned()))
}

fn bind(
    member: &JsValue,
    agents: &Array,
    registry: &JsValue,
    messages: &JsValue,
) -> Result<Binding, JsValue> {
    let id = get(member, "vcs");
    let agent = if id.is_truthy() {
        agents
            .iter()
            .find(|a| get(a, "id") == id)
            .ok_or_else(|| failure(messages, "vcs"))?
    } else {
        JsValue::UNDEFINED
    };
    let saved = get(member, "settings");
    if !matches_provider(&saved, registry)?
        || (agent.is_truthy() && !matches_provider(&get(&agent, "settings"), registry)?)
    {
        return Err(failure(messages, "model"));
    }
    let current = call(registry, "restoreSettings", &[&saved])?;
    let preset = if agent.is_truthy() {
        let preset = call(registry, "agentSettings", &[&agent])?;
        let model = call(registry, "getModel", &[&get(&preset, "model")])?;
        if !usable(&model) {
            return Err(failure(messages, "vcsModel"));
        }
        preset
    } else {
        JsValue::UNDEFINED
    };
    let vcs = get(&preset, "vcs");
    let locked = get(&vcs, "locked").is_truthy();
    let base = if locked { &preset } else { &current };
    let model = call(registry, "getModel", &[&get(base, "model")])?;
    if !usable(&model) || get(&model, "id") != get(&saved, "model") {
        return Err(failure(messages, "checkModel"));
    }
    if locked {
        for key in ["effort", "pro"] {
            put(&current, key, get(&preset, key));
        }
    }
    // An unlocked VCS still limits both tools and supplies its own instructions.
    if preset.is_truthy() {
        for key in ["web", "code"] {
            put(
                &current,
                key,
                get(&current, key).is_truthy() && get(&preset, key).is_truthy(),
            );
        }
        put(&current, "system", get(&preset, "system"));
    }
    put(&current, "vcs", vcs);
    put(&current, "image", false);
    Ok(Binding {
        settings: call(registry, "withModel", &[&model, &current])?,
        agent,
    })
}

#[wasm_bindgen]
pub fn team_configured(
    member: &JsValue,
    agents: &Array,
    registry: &JsValue,
    messages: &JsValue,
) -> Result<JsValue, JsValue> {
    Ok(bind(member, agents, registry, messages)?.settings)
}

#[wasm_bindgen]
pub fn team_input_limit(
    member: &JsValue,
    settings: &JsValue,
    registry: &JsValue,
) -> Result<u32, JsValue> {
    let model = call(registry, "getModel", &[&get(settings, "model")])?;
    let limit = call(registry, "outputLimit", &[&model])?;
    Ok(team_room(
        budget(&get(&model, "context")).unwrap_or_default(),
        budget(&get(member, "window")).unwrap_or_default(),
        budget(&get(settings, "maxTokens")).unwrap_or_default(),
        budget(&limit).unwrap_or_default(),
    ))
}

fn blank(text: &JsValue) -> Result<bool, JsValue> {
    let text = text
        .dyn_ref::<JsString>()
        .ok_or_else(|| err("Expected text"))?;
    Ok(text.trim().length() == 0)
}

fn valid_parameters(settings: &JsValue) -> bool {
    [("temperature", 2), ("topP", 1), ("repetition", 2)]
        .into_iter()
        .all(|(key, max)| {
            let value = get(settings, key);
            value.is_undefined()
                || (if key == "temperature" {
                    value.ge(&0.into())
                } else {
                    value.gt(&0.into())
                }) && value.le(&max.into())
        })
}

fn mission(member: &JsValue, skills: &Array) -> JsString {
    let parts = Array::new();
    let instruction = get(member, "mission");
    if instruction.is_truthy() {
        parts.push(&instruction);
    }
    for skill in skills.iter() {
        let line = Array::of2(&get(&skill, "name"), &get(&skill, "text")).join("\n");
        parts.push(&line);
    }
    parts.join("\n\n")
}

#[wasm_bindgen]
pub fn team_prepare(
    members: &Array,
    task: &JsValue,
    registry: &JsValue,
    messages: &JsValue,
    adapters: &JsValue,
) -> Result<Array, JsValue> {
    if blank(task)? {
        return Err(failure(messages, "task"));
    }
    let agents = call(adapters, "agents", &[])?.dyn_into::<Array>()?;
    // Validate the whole lookup before a parallel team can make its first
    // request. Execution re-reads the same list to check for revoked access.
    if agents.iter().any(|agent| {
        let id = get(&agent, "id");
        !id.is_string() || !id.is_truthy()
    }) {
        return Err(failure(messages, "vcs"));
    }
    let participants = Array::new();
    for member in members.iter() {
        let Binding { settings, agent } = bind(&member, &agents, registry, messages)?;
        let name = get(&member, "name");
        if blank(&name)? || !valid_parameters(&settings) {
            return Err(failure(messages, "parameters"));
        }
        let limit = team_input_limit(&member, &settings, registry)?;
        if limit == 0 || get(&get(&member, "settings"), "maxTokens") != get(&settings, "maxTokens")
        {
            let message = Array::of2(&name, &get(messages, "window")).join(" · ");
            let error = err("");
            put(&error, "message", message);
            return Err(error);
        }
        let skills = call(adapters, "skills", &[&get(&member, "skills")])?.dyn_into::<Array>()?;
        let prepared = obj(&[
            ("s", settings),
            ("limit", limit.into()),
            ("name", name),
            ("agent", agent),
            ("mission", mission(&member, &skills).into()),
            ("skills", skills.into()),
        ]);
        // Check the first prompt before reading the next member's profile.
        participants.push(&call(adapters, "participant", &[&prepared])?);
    }
    Ok(participants)
}
