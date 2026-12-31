//! Decide which fields belong to a history projection. Keep the JS objects,
//! including large turn arrays, on the caller's side of the bridge.
use crate::versions::VersionGroups;
use crate::{get, Array};
use wasm_bindgen::prelude::*;

// The metadata layout in versions.rs uses the low bits for branch flags.
// These extra facts are only sent for four-cell organization records.
#[wasm_bindgen]
pub enum HistoryFact {
    Named = 16384,
    HasTurns = 32768,
    HasTitle = 65536,
    LegacyOrganization = 131072,
}

#[wasm_bindgen]
#[derive(Debug, PartialEq)]
pub enum HistoryProjection {
    Topic,
    KeepTitle,
    ShareTitle,
}

pub(crate) fn projection(row: u32, source: u32, organized: f64) -> Option<HistoryProjection> {
    if organized > 0. || source & HistoryFact::LegacyOrganization as u32 != 0 {
        return Some(if source & HistoryFact::HasTitle as u32 != 0 {
            HistoryProjection::ShareTitle
        } else {
            HistoryProjection::KeepTitle
        });
    }
    // An original can lend its topic, never its name, folder or star. A
    // draft-only revision must neither provide nor receive an unsent topic.
    let unnamed_chat = |flags: u32| {
        flags & HistoryFact::Named as u32 == 0 && flags & HistoryFact::HasTurns as u32 != 0
    };
    (unnamed_chat(row) && unnamed_chat(source)).then_some(HistoryProjection::Topic)
}

// Return [from, to, organized, override metadata]. Preserve metadata from
// other revisions when the only change is a provisional draft label.
#[wasm_bindgen]
pub fn sidebar_refresh(
    groups: &VersionGroups,
    recent: &Array,
    original: &JsValue,
    first: &JsValue,
    active: &JsValue,
) -> Option<Vec<u32>> {
    let has_metadata = || groups.metadata(&get(first, "id")).is_truthy();
    if let Some(mut patch) = groups.sidebar_patch(first, active) {
        patch.push(u32::from(patch[2] != 0 || has_metadata()));
        return Some(patch);
    }
    let at = recent.index_of(original, 0);
    if at < 0 || has_metadata() {
        return None;
    }
    Some(vec![at as u32, at as u32, 0, 0])
}

#[cfg(test)]
mod tests {
    use super::{projection, HistoryFact, HistoryProjection::*};

    #[test]
    fn original_topic_requires_two_unnamed_nonempty_conversations() {
        let turns = HistoryFact::HasTurns as u32;
        let named = turns | HistoryFact::Named as u32;
        for organized in [0., -1., f64::NAN] {
            assert_eq!(projection(turns, turns, organized), Some(Topic));
            for excluded in [0, named] {
                assert_eq!(projection(turns, excluded, organized), None);
                assert_eq!(projection(excluded, turns, organized), None);
            }
        }
    }

    #[test]
    fn explicit_organization_shares_only_non_placeholder_titles() {
        assert_eq!(projection(0, 0, 1.), Some(KeepTitle));
        assert_eq!(
            projection(0, HistoryFact::HasTitle as u32, 1.),
            Some(ShareTitle)
        );
    }
}
