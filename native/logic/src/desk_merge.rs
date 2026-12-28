use std::collections::BTreeSet;
use wasm_bindgen::prelude::*;

/// The first content digest is the working desk. The rest are recoverable
/// versions. Compare against the last successful sync, never device clocks.
#[wasm_bindgen]
pub fn merge_desk(base: &str, local: Vec<String>, remote: Vec<String>) -> Vec<String> {
    let mut local = local.into_iter();
    let mut remote = remote.into_iter();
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
    copies.remove(&primary);
    std::iter::once(primary).chain(copies).collect()
}

#[cfg(test)]
mod tests {
    use super::merge_desk;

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
}
