use super::*;

fn root(chat: &JsValue) -> JsValue {
    let branch = record(chat).branch();
    if branch.is_truthy() {
        or(record(&branch).root(), || record(chat).id())
    } else {
        record(chat).id()
    }
}

struct Node {
    chat: JsValue,
    branch: JsValue,
}

fn tree(list: &Array, groups: Option<&VersionGroups>, show_branch: bool) -> Array {
    let mut ids = Ids::default();
    let mut nodes = Vec::<Node>::with_capacity(list.length() as usize);
    for chat in list.iter() {
        let id = record(&chat).id();
        let branch = if let Some(groups) = groups {
            // Promote the visible version of the parent, while keeping
            // the original branch's label and cutoff.
            let base = groups.base(&id);
            let branch = if base.is_truthy() {
                record(&base).branch()
            } else {
                JsValue::UNDEFINED
            };
            if branch.is_truthy() {
                let parent = record(&branch).parent();
                let head = groups.head(&parent);
                let projected = assign(&branch);
                record(&projected).set_parent(&if head.is_truthy() {
                    record(&head).id()
                } else {
                    parent
                });
                projected
            } else {
                branch
            }
        } else {
            record(&chat).branch()
        };
        let index = ids.intern(id);
        let node = Node { chat, branch };
        if index == nodes.len() {
            nodes.push(node)
        } else {
            nodes[index] = node
        }
    }
    let count = nodes.len();
    let parents: Vec<_> = nodes
        .iter()
        .map(|node| {
            if !node.branch.is_truthy() {
                return count;
            }
            let parent = record(&node.branch).parent();
            if parent.is_truthy() {
                ids.find(&parent).unwrap_or(count)
            } else {
                count
            }
        })
        .collect();
    // A full legacy tree used a Map (last duplicate wins) for linked
    // children, but seeded disconnected components from the original list.
    let seeds = if show_branch && count != list.length() as usize {
        list.iter()
            .filter_map(|chat| ids.find(&record(&chat).id()))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    let rows = Array::new();
    visit(
        &parents,
        ids.find(&"".into()),
        &seeds,
        |i, depth, mask, seed| {
            let rails = Array::new();
            for bit in (0..depth.min(8)).rev() {
                rails.push(&((mask & (1 << bit)) != 0).into());
            }
            let row = js_sys::Object::new();
            let out = record(&row);
            if let Some(index) = seed.filter(|_| !seeds.is_empty() && groups.is_none()) {
                let original = list.get(index as u32);
                out.set_chat(&original);
                out.set_branch(&record(&original).branch());
            } else {
                out.set_chat(&nodes[i].chat);
                if show_branch {
                    out.set_branch(&nodes[i].branch);
                }
            }
            out.set_level(depth);
            out.set_rails(&rails);
            rows.push(&row);
        },
    );
    rows
}

// Iterative DFS visits siblings in reverse insertion order. Storing just
// the last eight connectors bounds space even on a very deep import.
fn visit(
    parents: &[usize],
    empty: Option<usize>,
    seeds: &[usize],
    mut emit: impl FnMut(usize, usize, u8, Option<usize>),
) {
    let n = parents.len();
    let mut first = vec![n; n + 1];
    let mut next = vec![n; n];
    for (i, &parent) in parents.iter().enumerate().rev() {
        next[i] = first[parent];
        first[parent] = i;
    }
    // Empty IDs shared the original root bucket.
    if let Some(id) = empty {
        first[id] = first[n];
    }
    let mut stack = Vec::new();
    let mut root = first[n];
    while root < n {
        stack.push((root, 0usize, 0u8));
        root = next[root];
    }
    let mut seen = vec![false; n];
    // Drain roots first. Seed disconnected cycles in input order and check
    // node zero again in case the first pass started at a different root.
    let count = if seeds.is_empty() { n } else { seeds.len() };
    for position in (0..count).chain(0..count.min(1)) {
        let seed = seeds.get(position).copied().unwrap_or(position);
        let mut disconnected = None;
        if stack.is_empty() && !seen[seed] {
            stack.push((seed, 0, 0));
            disconnected = Some(position);
        }
        while let Some((i, depth, rails)) = stack.pop() {
            if seen[i] {
                continue;
            }
            seen[i] = true;
            emit(i, depth, rails, disconnected.take());
            let mut child = first[i];
            while child < n {
                stack.push((child, depth + 1, (rails << 1) | u8::from(child != first[i])));
                child = next[child];
            }
        }
    }
}

#[wasm_bindgen]
pub fn lineage(active: &JsValue, list: &Array) -> Array {
    let family = Array::new();
    let root_id = root(active);
    for chat in list.iter() {
        if root(&chat) == root_id {
            family.push(&chat);
        }
    }
    family.push(active);
    tree(&family, None, false)
}

#[wasm_bindgen]
pub fn branch_tree(active: &JsValue, list: &Array, include_versions: bool) -> Array {
    let root_id = root(active);
    let id = record(active).id();
    let mut current = None;
    let family = Array::new_with_length(1);
    for chat in list.iter() {
        if record(&chat).id() == id {
            current.get_or_insert(chat);
        } else if root(&chat) == root_id {
            family.push(&chat);
        }
    }
    let selected = if let Some(meta) = current.filter(|c| organized(c) >= organized(active)) {
        let updated = assign(active);
        copy_keys(
            &updated,
            &meta,
            &["name", "autoTitle", "starred", "organizedAt"],
        );
        updated
    } else {
        active.clone()
    };
    family.set(0, selected);
    if include_versions {
        return tree(&family, None, true);
    }
    let groups = VersionGroups::build(&family, &id, false);
    tree(&groups.visible(), Some(&groups), true)
}

#[cfg(test)]
mod tests {
    use super::visit;

    #[test]
    fn self_cycle_and_orphans_are_visited_once_after_roots() {
        let mut visited = Vec::new();
        visit(&[0, 5, 1, 1, 5], None, &[], |id, level, rails, _| {
            visited.push((id, level, rails))
        });
        assert_eq!(
            visited,
            [(4, 0, 0), (1, 0, 0), (3, 1, 1), (2, 1, 0), (0, 0, 0)]
        );
    }
}
