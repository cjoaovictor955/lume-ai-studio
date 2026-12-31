use crate::desk_codec::MAX_DESK_ITEMS;
use crate::{call, err, get, nullish, obj, put, wait};
use js_sys::{Array, JsString, Map, Set, JSON};
use std::collections::BTreeSet;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = JSON, js_name = parse, catch)]
    fn parse_key(key: &JsValue) -> Result<JsValue, JsValue>;
}

// Sync scans the v1 string keys only. Compare the original JS strings, even
// for legacy project names with unpaired UTF-16 code units.
fn address(key: &JsValue) -> Option<Array> {
    if !key.dyn_ref::<JsString>()?.starts_with("[", 0) {
        return None;
    }
    let parts = parse_key(key).ok()?.dyn_into::<Array>().ok()?;
    let mode = parts.get(1);
    (parts.length() == 3
        && parts.get(0).is_string()
        && (mode == "work" || mode == "code")
        && parts.get(2).is_string()
        && JsValue::from(JSON::stringify(&parts).ok()?) == *key)
        .then_some(parts)
}

#[wasm_bindgen]
pub fn desk_keys(keys: &Array, suffix: &JsValue) -> Array {
    keys.iter()
        .filter(|key| address(key).is_some_and(|parts| parts.get(0) == *suffix))
        .collect()
}

#[wasm_bindgen]
pub fn desk_suffix(key: &JsValue, strict: bool) -> Option<JsValue> {
    // Local change events also accept the older, shorter key shapes.
    let parts = if strict {
        address(key)?
    } else {
        parse_key(key).ok()?.dyn_into::<Array>().ok()?
    };
    let suffix = parts.get(0);
    suffix.is_string().then_some(suffix)
}

/// The first content digest is the working desk. The rest are recoverable
/// versions. Compare against the last successful sync, never device clocks.
#[cfg(test)]
fn merge_desk(base: &str, local: Vec<String>, remote: Vec<String>) -> Vec<String> {
    merge_ids(base, &local, &remote)
        .into_iter()
        .cloned()
        .collect()
}

fn merge_ids<'a>(base: &str, local: &'a [String], remote: &'a [String]) -> Vec<&'a String> {
    let mut local = local.iter();
    let mut remote = remote.iter();
    let heads = (local.next(), remote.next());
    let mut copies: BTreeSet<_> = local.chain(remote).collect();
    let primary = match heads {
        (None, None) => return vec![],
        (Some(a), None) | (None, Some(a)) => a,
        (Some(a), Some(b)) if a == base => b,
        (Some(a), Some(b)) => {
            if b != base && a != b {
                copies.insert(b);
            }
            a
        }
    };
    copies.remove(primary);
    std::iter::once(primary).chain(copies).collect()
}

struct Decision<'a> {
    merged: Vec<&'a String>,
    upload: bool,
    import: bool,
    replace: bool,
    copies: usize,
}

fn decide<'a>(base: &str, local: &'a [String], remote: &'a [String]) -> Decision<'a> {
    let merged = merge_ids(base, local, remote);
    let import = !local.iter().eq(merged.iter().copied());
    let copies = if import && merged.len() > 1 {
        let known: BTreeSet<_> = local.iter().collect();
        merged
            .iter()
            .skip(1)
            .filter(|id| !known.contains(**id))
            .count()
    } else {
        0
    };
    Decision {
        upload: !remote.iter().eq(merged.iter().copied()),
        replace: local.first() != merged.first().copied(),
        merged,
        import,
        copies,
    }
}

fn revisions(rows: &Array, lookup: &Map) -> Result<Vec<String>, JsValue> {
    rows.iter()
        .map(|row| {
            let id = get(&row, "revision");
            lookup.set(&id, &row);
            id.as_string().ok_or_else(|| err("Invalid desk revision"))
        })
        .collect()
}

#[wasm_bindgen]
pub async fn desk_sync_plan(
    suffix: JsValue,
    local: Map,
    decoded: Array,
    import_local: bool,
    io: JsValue,
) -> Result<JsValue, JsValue> {
    let remote = Map::new();
    for entry in decoded.iter() {
        let key = JSON::stringify(&Array::of3(
            &suffix,
            &get(&entry, "mode"),
            &get(&entry, "project"),
        ))?;
        remote.set(&key, &entry);
    }
    let keys = Array::from(&local.keys()).concat(&Array::from(&remote.keys()));
    let keys = Array::from(&Set::new(&keys)).sort();
    // Valid inputs can produce an unreadable bundle when combined. Check
    // the distinct keys and revisions, never truncate recoverable copies.
    let limit_error = || call(&io, "limitError", &[&MAX_DESK_ITEMS.into()]);
    if keys.length() > MAX_DESK_ITEMS {
        return Err(limit_error()?);
    }
    let entries = Array::new();
    let changes = Map::new();
    let (mut changed, mut pending) = (false, false);
    let (mut imports, mut copies) = (0usize, 0usize);
    for key in keys.iter() {
        let current = local.get(&key);
        let other = remote.get(&key);
        let lookup = Map::new();
        let here = if current.is_undefined() {
            Vec::new()
        } else {
            let version = wait(&io, "localVersion", &[&get(&current, "data")]).await?;
            let saved = wait(&io, "checkedCopies", &[&get(&current, "copies")])
                .await?
                .dyn_into::<Array>()?;
            revisions(&Array::of1(&version).concat(&saved), &lookup)?
        };
        // The remote bundle already passed decode_desks. Digest the same
        // canonical JS records used for upload without round-tripping JSON.
        let there = if other.is_undefined() {
            Vec::new()
        } else {
            let versions = wait(&io, "versions", &[&get(&other, "versions")])
                .await?
                .dyn_into::<Array>()?;
            revisions(&versions, &lookup)?
        };
        let previous = get(&current, "base");
        let base = if import_local || nullish(&previous) {
            String::new()
        } else {
            previous
                .as_string()
                .ok_or_else(|| err("Invalid desk revision"))?
        };
        let decision = decide(&base, &here, &there);
        if decision.merged.len() > MAX_DESK_ITEMS as usize {
            return Err(limit_error()?);
        }
        let Some(&head) = decision.merged.first() else {
            return Err(err("Empty desk"));
        };
        let parts = address(&key).ok_or_else(|| err("Invalid desk key"))?;
        let project = call(&io, "projectId", &[&parts.get(2)])?;
        let versions = Array::new();
        let saved = Array::new();
        for (index, id) in decision.merged.iter().enumerate() {
            let copy = lookup.get(&JsValue::from_str(id));
            versions.push(&get(&copy, "data"));
            if index > 0 {
                saved.push(&copy);
            }
        }
        entries.push(&obj(&[
            ("mode", parts.get(1)),
            ("project", project),
            ("versions", versions.clone().into()),
        ]));
        changed |= decision.upload;
        // A busy desk still participates in the outgoing bundle. Never
        // acknowledge its incoming head until the local write can succeed.
        if decision.replace && call(&io, "deskBusy", &[&key])?.is_truthy() && !import_local {
            pending = true;
            continue;
        }
        let next = if import_local {
            previous.clone()
        } else {
            JsValue::from_str(head)
        };
        let change = obj(&[("current", current)]);
        imports += usize::from(decision.import);
        copies += decision.copies;
        if decision.replace {
            put(&change, "replace", versions.get(0));
        }
        if previous != next || decision.import {
            put(
                &change,
                "metadata",
                obj(&[("base", next), ("copies", saved.into())]),
            );
        }
        // Unchanged desks also take part in the atomic revision check.
        changes.set(&key, &change);
    }
    let data = obj(&[("version", 1.into()), ("entries", entries.into())]);
    Ok(obj(&[
        ("data", data),
        ("changed", changed.into()),
        ("imports", imports.into()),
        ("copies", copies.into()),
        ("pending", pending.into()),
        ("changes", changes.into()),
    ]))
}

#[wasm_bindgen]
pub async fn desk_restore_plan(
    key: JsValue,
    current: JsValue,
    revision: JsValue,
    expected: JsValue,
    io: JsValue,
) -> Result<JsValue, JsValue> {
    if !current.is_truthy() || get(&current, "revision") != expected {
        return Ok(JsValue::UNDEFINED);
    }
    let saved = wait(&io, "checkedCopies", &[&get(&current, "copies")])
        .await?
        .dyn_into::<Array>()?;
    let Some(selected) = saved.iter().find(|copy| get(copy, "revision") == revision) else {
        return Ok(JsValue::UNDEFINED);
    };
    let previous = wait(&io, "localVersion", &[&get(&current, "data")]).await?;
    let old = get(&previous, "revision");
    let copies: Array = saved
        .iter()
        .filter(|copy| {
            let id = get(copy, "revision");
            id != revision && id != old
        })
        .collect();
    if old != revision {
        copies.push(&previous);
    }
    let metadata = obj(&[("base", get(&current, "base")), ("copies", copies.into())]);
    let changes = Map::new();
    changes.set(
        &key,
        &obj(&[
            ("current", current),
            ("replace", get(&selected, "data")),
            ("metadata", metadata),
        ]),
    );
    Ok(changes.into())
}

#[cfg(test)]
mod tests {
    use super::{decide, merge_desk};

    fn ids(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn follows_a_one_sided_edit_without_archiving_the_base() {
        assert_eq!(
            merge_desk("a", ids(&["a", "copy"]), ids(&["b"])),
            ids(&["b", "copy"])
        );
        assert_eq!(merge_desk("a", ids(&["b"]), ids(&["a"])), ids(&["b"]));
    }

    #[test]
    fn preserves_both_edits_and_merges_existing_copies_only_once() {
        let merged = merge_desk("a", ids(&["b", "z"]), ids(&["c", "x", "z"]));
        assert_eq!(merged, ids(&["b", "c", "x", "z"]));
        assert_eq!(merge_desk("b", merged.clone(), merged.clone()), merged);
    }

    #[test]
    fn initial_import_is_conservative_and_idempotent() {
        assert!(merge_desk("", vec![], vec![]).is_empty());
        assert_eq!(merge_desk("", vec![], ids(&["a"])), ids(&["a"]));
        assert_eq!(
            merge_desk("", ids(&["a", "b"]), ids(&["b"])),
            ids(&["a", "b"])
        );
    }

    #[test]
    fn restoring_a_copy_swaps_the_primary_without_a_duplicate() {
        assert_eq!(
            merge_desk("a", ids(&["b", "a"]), ids(&["a", "b"])),
            ids(&["b", "a"])
        );
    }

    #[test]
    fn count_only_new_recoverable_copies_and_recheck_unchanged_heads() {
        let local = ids(&["a", "old"]);
        let remote = ids(&["b", "old", "old", "z"]);
        let conflict = decide("", &local, &remote);
        assert!(conflict.import && conflict.upload && !conflict.replace);
        assert_eq!(conflict.copies, 2);
        let advance = decide("a", &local, &remote);
        assert!(advance.replace && advance.import && advance.upload);
        assert_eq!(advance.copies, 1);
        let repeat = decide("a", &local, &local);
        assert!(!repeat.replace && !repeat.import && !repeat.upload);
        assert_eq!(repeat.copies, 0);
    }
}
