//! Snapshot of a folder hierarchy. Slot zero is never a valid folder.
//! Imported data may be cyclic or incomplete. No recursive walks or JS
//! callbacks are needed, and chat order is independent of folder order.
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct FolderIndex {
    parent: Vec<u32>,
    child: Vec<u32>,
    sibling: Vec<u32>,
}

#[wasm_bindgen]
impl FolderIndex {
    #[wasm_bindgen(constructor)]
    pub fn new(parents: &[u32]) -> Self {
        let n = parents.len();
        let mut parent = vec![0; n + 1];
        let mut child = vec![0; n + 1];
        let mut sibling = vec![0; n + 1];
        for (offset, &p) in parents.iter().enumerate() {
            if p != 0 && p as usize <= n {
                let slot = offset + 1;
                parent[slot] = p;
                sibling[slot] = child[p as usize];
                child[p as usize] = slot as u32;
            }
        }
        Self {
            parent,
            child,
            sibling,
        }
    }

    pub fn path(&self, mut slot: u32) -> Vec<u32> {
        if slot == 0 || slot as usize >= self.parent.len() {
            return Vec::new();
        }
        let mut seen = vec![false; self.parent.len()];
        let mut path = Vec::new();
        while slot != 0 && !seen[slot as usize] {
            seen[slot as usize] = true;
            path.push(slot - 1);
            slot = self.parent[slot as usize];
        }
        path.reverse();
        path
    }

    pub fn members(&self, root: u32, chats: &[u32]) -> Vec<u32> {
        if root == 0 || root as usize >= self.parent.len() || chats.is_empty() {
            return Vec::new();
        }
        let mut selected = vec![false; self.parent.len()];
        let mut stack = vec![root];
        selected[root as usize] = true;
        while let Some(slot) = stack.pop() {
            let mut child = self.child[slot as usize] as usize;
            while child != 0 {
                if !selected[child] {
                    selected[child] = true;
                    stack.push(child as u32);
                }
                child = self.sibling[child] as usize;
            }
        }
        chats
            .iter()
            .enumerate()
            .filter(|(_, id)| selected.get(**id as usize) == Some(&true))
            .map(|(i, _)| i as u32)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::FolderIndex;

    #[test]
    fn cycles_and_invalid_edges_are_bounded() {
        let tree = FolderIndex::new(&[2, 3, 2, u32::MAX, 4, 6]);
        assert_eq!(tree.path(1), [2, 1, 0]);
        assert_eq!(tree.path(5), [3, 4]);
        assert_eq!(tree.path(6), [5]);
        assert!(tree.path(u32::MAX).is_empty());
        let chats = [2, 5, 0, 1, u32::MAX, 6, 3, 2];
        assert_eq!(tree.members(3, &chats), [0, 3, 6, 7]);
        assert_eq!(tree.members(4, &chats), [1]);
        assert!(tree.members(0, &chats).is_empty());
    }
}
