use super::*;

#[wasm_bindgen]
pub fn branch_tree(
    list: &Array,
    slots: usize,
    data: &[f64],
    empty: usize,
    lineage: bool,
    expanded: bool,
) -> Vec<u32> {
    let rows = Rows {
        list,
        data,
        slots,
        width: if expanded { 4 } else { 8 },
    };
    let selected = list.length() as usize - 1;
    let active = rows.slot(selected, ID);
    let root = |i| match rows.slot(i, if expanded { 2 } else { ROOT }) {
        0 => rows.slot(i, ID),
        root => root,
    };
    let family_root = root(selected);
    let mut family = Vec::with_capacity(selected + 1);
    let mut metadata = NONE;
    let mut matched = false;
    if !lineage {
        family.push(selected as u32)
    }
    for i in 0..selected {
        if !lineage && rows.slot(i, ID) == active {
            if !matched && rows.cell(i, ORGANIZED) >= rows.cell(selected, ORGANIZED) {
                metadata = i;
            }
            matched = true;
        } else if root(i) == family_root {
            family.push(i as u32);
        }
    }
    if lineage {
        family.push(selected as u32)
    }
    let graph = (!expanded)
        .then(|| Groups::build(&rows, family.iter().map(|&i| i as usize), active, false));
    let entries = graph.as_ref().map_or(&family, |g| &g.visible);
    let mut positions = vec![NONE; slots + 1];
    let mut nodes = Vec::with_capacity(entries.len());
    for &i in entries {
        let slot = &mut positions[rows.slot(i as usize, ID)];
        if *slot == NONE {
            *slot = nodes.len();
            nodes.push(i);
        } else {
            nodes[*slot] = i;
        }
    }
    // Project the base's branch and the visible head of its parent while
    // retaining all other fields on their original JS objects.
    let projection = |i: usize| {
        let Some(groups) = &graph else {
            return (i, NONE, rows.slot(i, 1));
        };
        let base = groups.by_id[groups.owners[rows.slot(i, ID)]];
        if base == NONE {
            return (NONE, NONE, 0);
        }
        let parent = rows.slot(base, PARENT);
        let head = groups.group(parent).head;
        (
            base,
            head,
            if head == NONE {
                parent
            } else {
                rows.slot(head, ID)
            },
        )
    };
    let n = nodes.len();
    let parents: Vec<_> = nodes
        .iter()
        .map(|&i| {
            let parent = projection(i as usize).2;
            if parent == empty {
                n
            } else {
                positions[parent].min(n)
            }
        })
        .collect();
    let seeds = if !lineage && n != entries.len() {
        entries
            .iter()
            .map(|&i| positions[rows.slot(i as usize, ID)])
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    let stride = if expanded { 3 } else { 5 };
    let mut out = Vec::with_capacity(1 + stride * n);
    out.push(metadata as u32);
    visit(
        &parents,
        (positions[empty] != NONE).then_some(positions[empty]),
        &seeds,
        |node, depth, mask, seed| {
            let i = if let Some(index) = seed.filter(|_| !seeds.is_empty() && expanded) {
                entries[index]
            } else {
                nodes[node]
            };
            out.extend([i, depth as u32, mask as u32]);
            if !expanded {
                let (base, head, _) = projection(i as usize);
                out.extend([base as u32, head as u32]);
            }
        },
    );
    out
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

#[cfg(test)]
mod tests {
    use super::visit;

    #[test]
    fn disconnected_cycle_preserves_first_duplicate_seed() {
        let mut visited = Vec::new();
        visit(&[2, 1], None, &[0, 1, 1], |id, _, _, seed| {
            visited.push((id, seed))
        });
        assert_eq!(visited, [(0, None), (1, Some(1))]);
    }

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
