use super::*;
use std::collections::{HashMap, HashSet};

// Index as a pair of adjacent coordinates. Regenerating an answer shares
// the prompt at the same turn. JS safe integer indices need more than 32 bits.
fn slot(index: f64, answer: bool) -> Option<u64> {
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

// Used for a chain of edits at one coordinate, and for malformed cycles
// where binary lifting alone cannot select the first visited coordinate.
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
    previous: Option<Point>,
    next: Option<Point>,
}

#[wasm_bindgen]
pub struct VersionIndex {
    ids: Ids,
    present: Vec<bool>,
    links: Vec<Option<Link>>,
    layers: Vec<Vec<Jump>>,
    cycle_owners: HashMap<Point, Point>,
    steps: HashMap<Point, Step>,
}

impl VersionIndex {
    fn owner(&mut self, point: Point) -> Point {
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

    fn build_steps(&mut self, order: &[usize]) {
        let mut parents = HashMap::new();
        let mut points = Vec::with_capacity(order.len());
        for &id in order {
            if let Some(link) = self.links[id] {
                let point = Point {
                    id,
                    slot: link.cutoff,
                };
                parents.insert(point, self.owner(link.parent));
                points.push(point);
            }
        }
        let mut groups: HashMap<Point, Vec<Point>> = HashMap::new();
        let mut roots = HashMap::new();
        for point in points {
            let root = resolve(point, &mut roots, |p| parents.get(&p).copied());
            let group = groups.entry(root).or_insert_with(|| {
                if self.present[root.id] {
                    vec![root]
                } else {
                    vec![]
                }
            });
            if point.id != root.id {
                group.push(point)
            }
        }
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
                        record(&self.ids.values[a.id])
                            .compare_id(&self.ids.values[b.id])
                            .cmp(&0)
                    })
            });
            for (i, &point) in group.iter().enumerate() {
                self.steps.insert(
                    point,
                    Step {
                        position: i + 1,
                        count: group.len(),
                        previous: i.checked_sub(1).map(|j| group[j]),
                        next: group.get(i + 1).copied(),
                    },
                );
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
            if self.present[id]
                && self.ids.values[id].is_truthy()
                && self.owner(Point { id, ..to }) == to
            {
                to.id = id;
                break;
            }
        }
        obj(&[
            ("id", self.ids.values[to.id].clone()),
            ("index", ((to.slot / 2) as f64).into()),
            ("side", to.side().into()),
        ])
    }

    fn step(&mut self, point: Point, via: Option<usize>) -> JsValue {
        let source = self.owner(point);
        let Some(step) = self.steps.get(&source).copied() else {
            return JsValue::UNDEFINED;
        };
        obj(&[
            ("position", step.position.into()),
            ("count", step.count.into()),
            ("previous", self.destination(step.previous, source, via)),
            ("next", self.destination(step.next, source, via)),
        ])
    }
}

#[wasm_bindgen]
impl VersionIndex {
    pub fn at(&mut self, id: &JsValue, index: f64, via: &JsValue) -> JsValue {
        if self.steps.is_empty() {
            return JsValue::UNDEFINED;
        }
        let (Some(id), Some(slot)) = (self.ids.find(id), slot(index, false)) else {
            return JsValue::UNDEFINED;
        };
        let via = self.ids.find(via);
        let prompt = self.step(Point { id, slot }, via);
        let answer = self.step(Point { id, slot: slot + 1 }, via);
        if prompt.is_undefined() && answer.is_undefined() {
            return JsValue::UNDEFINED;
        }
        obj(&[("prompt", prompt), ("answer", answer)])
    }
}

#[wasm_bindgen]
pub fn version_index(rows: &JsValue) -> VersionIndex {
    let mut ids = Ids::default();
    let rows = rows.unchecked_ref::<Array>();
    let mut links = Vec::new();
    let mut order = Vec::new();
    // Unrelated chats never participate in a jump. Keep the layers
    // proportional to the number of edits, even in a large library.
    for row in rows.iter() {
        let link = record(&row).link();
        if !link.is_truthy() {
            continue;
        }
        let id = ids.intern(record(&row).id());
        let answer = is_answer(&record(&link).side());
        let Some(cutoff) = record(&link).index().as_f64().and_then(|i| slot(i, answer)) else {
            continue;
        };
        let Some(at) = record(&link).at().as_f64().and_then(|i| slot(i, answer)) else {
            continue;
        };
        let parent = Point {
            id: ids.intern(record(&link).parent()),
            slot: at,
        };
        let created = record(&link).created().as_f64().unwrap_or(0.);
        links.resize(ids.values.len(), None);
        if links[id].is_none() {
            order.push(id)
        }
        links[id] = Some(Link {
            parent,
            cutoff,
            created,
        });
    }
    let mut present = vec![false; ids.values.len()];
    if !order.is_empty() {
        for row in rows.iter() {
            if let Some(id) = ids.find(&record(&row).id()) {
                present[id] = true;
            }
        }
    }
    links.resize(ids.values.len(), None);
    let mut index = VersionIndex {
        ids,
        present,
        layers: layers(&links),
        links,
        cycle_owners: HashMap::new(),
        steps: HashMap::new(),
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
