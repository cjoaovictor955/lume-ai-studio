use super::*;
use std::collections::{HashMap, HashSet};

// Revision arrows depend only on the connected edit graph of the displayed
// chat. Thread names alone cannot establish this: old edits can refer across
// threads, skip a missing parent, or share a parent not present on this device.
// Label the graph once per sidebar snapshot. Slot zero is never an ID.
#[derive(Default)]
pub(super) struct Components(Vec<u32>);

impl Components {
    fn root(&mut self, mut slot: usize) -> usize {
        while self.0[slot] != slot as u32 {
            let parent = self.0[slot] as usize;
            self.0[slot] = self.0[parent];
            slot = parent;
        }
        slot
    }

    pub(super) fn join(&mut self, slots: usize, child: usize, parent: usize) {
        if self.0.is_empty() {
            self.0.resize(slots + 1, 0);
        }
        if self.0[child] == 0 {
            self.0[child] = child as u32;
        }
        if self.0[parent] == 0 {
            self.0[parent] = parent as u32;
        }
        let from = self.root(child);
        let to = self.root(parent);
        self.0[from] = to as u32;
    }

    pub(super) fn finish(&mut self) {
        for slot in 1..self.0.len() {
            if self.0[slot] != 0 {
                self.0[slot] = self.root(slot) as u32;
            }
        }
    }

    pub(super) fn label(&self, active: usize) -> u32 {
        self.0.get(active).copied().unwrap_or(0)
    }

    pub(super) fn rows(&self, active: usize, summaries: &[(u32, u16)]) -> Vec<u32> {
        let label = self.label(active);
        if label == 0 {
            return Vec::new();
        }
        // Preserve snapshot order for duplicate legacy IDs and creation ties.
        summaries
            .iter()
            .enumerate()
            .filter_map(|(i, &(id, _))| (self.0[id as usize] == label).then_some(i as u32))
            .collect()
    }
}

// Index as a pair of adjacent coordinates. Regenerating an answer shares
// the prompt at the same turn. JS safe integer indices need more than 32 bits.
pub(super) fn slot(index: f64, answer: bool) -> Option<u64> {
    if !(0.0..=9_007_199_254_740_991.).contains(&index) || index.fract() != 0. {
        return None;
    }
    Some((index as u64) * 2 + u64::from(answer))
}

#[derive(Clone, Copy, Eq, PartialEq, Hash)]
struct Point {
    id: usize,
    slot: u64,
}
impl Point {
    fn side(self) -> &'static str {
        if self.slot & 1 == 0 {
            "prompt"
        } else {
            "answer"
        }
    }
}

#[derive(Clone, Copy)]
struct Link {
    parent: Point,
    cutoff: u64,
    created: f64,
}

#[derive(Clone, Copy)]
struct Jump {
    to: usize,
    cutoff: u64,
}

// Each layer doubles the distance and records the earliest edit along
// the path. A slot shared through the whole jump precedes that cutoff.
fn layers(links: &[Option<Link>]) -> Vec<Vec<Jump>> {
    // An ancestor can only own a position strictly before an edit. When
    // every edit cuts at the same position and no parent target precedes
    // it, all earlier positions are guaranteed to have no revision arrows.
    let mut edits = links.iter().flatten();
    let Some(first) = edits.next() else {
        return Vec::new();
    };
    if first.parent.slot >= first.cutoff
        && edits.all(|l| l.cutoff == first.cutoff && l.parent.slot >= first.cutoff)
    {
        return Vec::new();
    }
    let n = links.len();
    let absent = Jump { to: n, cutoff: 0 };
    let mut levels: Vec<Vec<Jump>> = vec![links
        .iter()
        .map(|link| {
            link.map_or(absent, |l| Jump {
                to: l.parent.id,
                cutoff: l.cutoff,
            })
        })
        .collect()];
    let mut distance = 1;
    while distance < n {
        let last = &levels[levels.len() - 1];
        let mut any = false;
        let next = last
            .iter()
            .map(|jump| {
                let Some(other) = last.get(jump.to).filter(|j| j.to < n) else {
                    return absent;
                };
                any = true;
                Jump {
                    to: other.to,
                    cutoff: jump.cutoff.min(other.cutoff),
                }
            })
            .collect();
        if !any {
            break;
        }
        levels.push(next);
        distance *= 2;
    }
    levels
}

// Binary lifting cannot select the first visited coordinate of a malformed cycle.
fn resolve(
    start: Point,
    known: &mut HashMap<Point, Point>,
    next: impl Fn(Point) -> Option<Point>,
) -> Point {
    let mut cursor = start;
    let mut path = HashSet::new();
    loop {
        if let Some(&found) = known.get(&cursor) {
            cursor = found;
            break;
        }
        let Some(parent) = next(cursor) else { break };
        if !path.insert(cursor) {
            break;
        }
        cursor = parent;
    }
    for point in path {
        known.insert(point, cursor);
    }
    cursor
}

#[derive(Clone, Copy)]
struct Step {
    position: usize,
    count: usize,
    offset: usize,
}

#[wasm_bindgen]
pub struct VersionIndex {
    ids: Map,
    values: Array,
    present: Vec<u8>,
    links: Vec<Option<Link>>,
    layers: Vec<Vec<Jump>>,
    cycle_owners: HashMap<Point, Point>,
    // Each edit ID has just one cutoff, but the same ID can be the
    // original version of many other slots. Only those need a point key.
    edits: Vec<Option<Step>>,
    originals: HashMap<Point, Step>,
    ordered: Vec<Point>,
}

impl VersionIndex {
    fn owner(&mut self, point: Point) -> Point {
        if self.layers.is_empty()
            || self.links[point.id].is_none_or(|link| point.slot >= link.cutoff)
        {
            return point;
        }
        let mut id = point.id;
        for level in self.layers.iter().rev() {
            let jump = level[id];
            if point.slot < jump.cutoff {
                id = jump.to
            }
        }
        if self.links[id].is_none_or(|link| point.slot >= link.cutoff) {
            return Point { id, ..point };
        }
        resolve(point, &mut self.cycle_owners, |p| {
            self.links[p.id]
                .filter(|l| p.slot < l.cutoff)
                .map(|l| Point {
                    id: l.parent.id,
                    ..p
                })
        })
    }

    fn groups(&mut self, order: &[usize]) -> HashMap<Point, Vec<Point>> {
        // There is at most one outgoing edit per ID. Only its own cutoff
        // can extend a chain, so cache roots by ID and reuse a single path.
        let mut parents = vec![None; self.links.len()];
        for &id in order {
            if let Some(link) = self.links[id] {
                parents[id] = Some(self.owner(link.parent));
            }
        }
        let mut groups: HashMap<Point, Vec<Point>> = HashMap::new();
        let mut roots = vec![None; parents.len()];
        let mut visiting = vec![false; parents.len()];
        let mut path = Vec::new();
        for &id in order {
            let Some(link) = self.links[id] else {
                continue;
            };
            let point = Point {
                id,
                slot: link.cutoff,
            };
            let mut root = point;
            while self.links[root.id].is_some_and(|link| link.cutoff == root.slot) {
                if let Some(known) = roots[root.id] {
                    root = known;
                    break;
                }
                if visiting[root.id] {
                    break;
                }
                visiting[root.id] = true;
                path.push(root.id);
                let Some(parent) = parents[root.id] else {
                    break;
                };
                root = parent;
            }
            for visited in path.drain(..) {
                visiting[visited] = false;
                roots[visited] = Some(root);
            }
            let group = groups.entry(root).or_insert_with(|| {
                if self.present[root.id] != 0 {
                    vec![root]
                } else {
                    vec![]
                }
            });
            if point.id != root.id {
                group.push(point)
            }
        }
        groups
    }

    fn build_steps(&mut self, order: &[usize]) {
        let groups = self.groups(order);
        // Store each target once. Adjacent offsets are only valid within
        // this group, even when another group starts at the next offset.
        self.ordered.reserve(order.len() + groups.len());
        self.originals.reserve(groups.len());
        self.edits.resize(self.links.len(), None);
        for (root, mut group) in groups {
            if group.len() < 2 {
                continue;
            }
            let time = |p: Point| {
                if root == p {
                    f64::NEG_INFINITY
                } else {
                    self.links[p.id].map_or(0., |l| l.created)
                }
            };
            group.sort_by(|&a, &b| {
                time(a)
                    .partial_cmp(&time(b))
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| {
                        record(&self.values.get(a.id as u32))
                            .compare_id(&self.values.get(b.id as u32))
                            .cmp(&0)
                    })
            });
            for (i, &point) in group.iter().enumerate() {
                let step = Step {
                    position: i + 1,
                    count: group.len(),
                    offset: self.ordered.len(),
                };
                if self.links[point.id].is_some_and(|link| point.slot == link.cutoff) {
                    self.edits[point.id] = Some(step);
                } else {
                    self.originals.insert(point, step);
                }
                self.ordered.push(point);
            }
        }
    }

    fn destination(&mut self, to: Option<Point>, source: Point, via: Option<usize>) -> JsValue {
        let Some(mut to) = to else {
            return JsValue::UNDEFINED;
        };
        // Prefer the exact continuation that started the preview when it
        // shares the destination, even if that continuation edited a later turn.
        for id in [via, self.links[source.id].map(|l| l.parent.id)]
            .into_iter()
            .flatten()
        {
            if self.present[id] != 0
                && self.values.get(id as u32).is_truthy()
                && self.owner(Point { id, ..to }) == to
            {
                to.id = id;
                break;
            }
        }
        obj(&[
            ("id", self.values.get(to.id as u32)),
            ("index", ((to.slot / 2) as f64).into()),
            ("side", to.side().into()),
        ])
    }

    fn step(&mut self, point: Point, via: Option<usize>) -> JsValue {
        let source = self.owner(point);
        let step = if self.links[source.id].is_some_and(|link| source.slot == link.cutoff) {
            self.edits[source.id]
        } else {
            self.originals.get(&source).copied()
        };
        let Some(step) = step else {
            return JsValue::UNDEFINED;
        };
        let previous = (step.position > 1).then(|| self.ordered[step.offset - 1]);
        let next = (step.position < step.count).then(|| self.ordered[step.offset + 1]);
        obj(&[
            ("position", step.position.into()),
            ("count", step.count.into()),
            ("previous", self.destination(previous, source, via)),
            ("next", self.destination(next, source, via)),
        ])
    }
}

#[wasm_bindgen]
impl VersionIndex {
    pub fn at(&mut self, id: &JsValue, index: f64, via: &JsValue) -> JsValue {
        if self.ordered.is_empty() {
            return JsValue::UNDEFINED;
        }
        let (Some(id), Some(slot)) = (
            self.ids.get(id).as_f64().map(|id| id as usize),
            slot(index, false),
        ) else {
            return JsValue::UNDEFINED;
        };
        let via = self.ids.get(via).as_f64().map(|id| id as usize);
        let prompt = self.step(Point { id, slot }, via);
        let answer = self.step(Point { id, slot: slot + 1 }, via);
        if prompt.is_undefined() && answer.is_undefined() {
            return JsValue::UNDEFINED;
        }
        obj(&[("prompt", prompt), ("answer", answer)])
    }
}

#[wasm_bindgen]
pub fn version_index(ids: Map, values: Array, present: Vec<u8>, data: &[f64]) -> VersionIndex {
    let mut links = vec![None; present.len()];
    let mut order = Vec::with_capacity(data.len() / 6);
    for &[id, parent, at, index, side, created] in data.as_chunks::<6>().0 {
        let id = id as usize;
        let answer = side != 0.;
        let (Some(at), Some(cutoff)) = (slot(at, answer), slot(index, answer)) else {
            continue;
        };
        if links[id].is_none() {
            order.push(id);
        }
        links[id] = Some(Link {
            parent: Point {
                id: parent as usize,
                slot: at,
            },
            cutoff,
            created,
        });
    }
    let mut index = VersionIndex {
        ids,
        values,
        present,
        layers: layers(&links),
        links,
        cycle_owners: HashMap::new(),
        edits: Vec::new(),
        originals: HashMap::new(),
        ordered: Vec::new(),
    };
    index.build_steps(&order);
    index
}

#[wasm_bindgen]
pub fn version_slot(at: &Function, origin: &JsValue, shown: &JsValue) -> Result<JsValue, JsValue> {
    if shown.is_truthy() {
        at.call3(
            &JsValue::UNDEFINED,
            &get(shown, "id"),
            &get(shown, "index"),
            &get(origin, "id"),
        )
    } else {
        at.call2(
            &JsValue::UNDEFINED,
            &get(origin, "id"),
            &get(origin, "index"),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn connected_edits_keep_ties_and_do_not_pull_in_unrelated_chats() {
        let mut components = Components::default();
        let rows = [(2, 0), (1, 0), (7, 0), (3, 0), (1, 0), (6, 0)];
        assert!(components.rows(2, &rows).is_empty());
        for (child, parent) in [(1, 4), (2, 3), (4, 3), (3, 2), (6, 6)] {
            components.join(7, child, parent);
        }
        components.finish();
        for active in 1..=4 {
            assert_eq!(components.rows(active, &rows), [0, 1, 3, 4]);
        }
        assert_eq!(components.rows(6, &rows), [5]);
        for active in [0, 7, 8] {
            assert!(components.rows(active, &rows).is_empty());
        }
    }

    #[test]
    fn repeated_edits_at_one_coordinate_need_no_ancestor_table() {
        let mut links = vec![None];
        for id in 0..10_000 {
            links.push(Some(Link {
                parent: Point { id, slot: 41 },
                cutoff: 41,
                created: id as f64,
            }));
        }
        assert!(layers(&links).is_empty());
        // A fresh edit can address a different turn in the parent.
        links[1].as_mut().unwrap().parent.slot = 39;
        assert!(!layers(&links).is_empty());
    }

    #[test]
    fn jumps_keep_the_first_cutoff_and_stop_at_missing_parents() {
        let links = [7, 6, 5, 8].map(|cutoff| {
            Some(Link {
                parent: Point {
                    id: 0,
                    slot: cutoff,
                },
                cutoff,
                created: 0.,
            })
        });
        let mut links = links.to_vec();
        for (i, link) in links.iter_mut().enumerate() {
            link.as_mut().unwrap().parent.id = i + 1
        }
        links.push(None);
        let jumps = layers(&links);
        assert_eq!((jumps[1][0].to, jumps[1][0].cutoff), (2, 6));
        assert_eq!((jumps[2][0].to, jumps[2][0].cutoff), (4, 5));
        assert_eq!(jumps[2][1].cutoff, 0);
    }

    #[test]
    fn adjacent_sides_use_distinct_coordinates_above_u32_max() {
        let index = 4_294_967_297.;
        assert_eq!(slot(index, false), Some(8_589_934_594));
        assert_eq!(slot(index, true), Some(8_589_934_595));
        assert_eq!(slot(-1., true), None);
    }
}
