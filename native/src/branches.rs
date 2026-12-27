#![no_std]

use core::sync::atomic::{AtomicU32, Ordering::Relaxed};

const LIMIT: usize = 65_536;
const VISITED: u32 = u32::MAX;

// Pairs of (parent, threshold) on input, (node, depth << 8 | rails)
// or (ancestor, minimum threshold) on output. count denotes no parent.
#[unsafe(no_mangle)]
pub static INPUT: [AtomicU32; LIMIT * 2] = [const { AtomicU32::new(0) }; LIMIT * 2];
#[unsafe(no_mangle)]
pub static OUTPUT: [AtomicU32; LIMIT * 2] = [const { AtomicU32::new(0) }; LIMIT * 2];
static FIRST: [AtomicU32; LIMIT + 1] = [const { AtomicU32::new(0) }; LIMIT + 1];
static NEXT: [AtomicU32; LIMIT] = [const { AtomicU32::new(0) }; LIMIT];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

// Build forward sibling lists, then visit siblings last to first. After
// linking, reuse INPUT as a DFS stack. Each node has at most one parent.
#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    if count > LIMIT {
        return false;
    }
    for head in &FIRST[..=count] {
        head.store(count as u32, Relaxed);
    }
    for i in (0..count).rev() {
        let parent = INPUT[2 * i].load(Relaxed) as usize;
        if parent > count {
            return false;
        }
        NEXT[i].store(FIRST[parent].load(Relaxed), Relaxed);
        FIRST[parent].store(i as u32, Relaxed);
    }
    let mut size = 0;
    let mut written = 0;
    let mut child = FIRST[count].load(Relaxed) as usize;
    while child < count {
        INPUT[2 * size].store(child as u32, Relaxed);
        INPUT[2 * size + 1].store(0, Relaxed);
        size += 1;
        child = NEXT[child].load(Relaxed) as usize;
    }
    // Seed zero initially drains the root stack. Recheck it last in case
    // it belongs to a disconnected cycle, retaining the existing tree order.
    for seed in (0..count).chain(0..count.min(1)) {
        if size == 0 && FIRST[seed].load(Relaxed) != VISITED {
            INPUT[0].store(seed as u32, Relaxed);
            INPUT[1].store(0, Relaxed);
            size = 1;
        }
        while size != 0 {
            size -= 1;
            let node = INPUT[2 * size].load(Relaxed) as usize;
            let flags = INPUT[2 * size + 1].load(Relaxed);
            let first = FIRST[node].load(Relaxed);
            if first == VISITED {
                continue;
            }
            FIRST[node].store(VISITED, Relaxed);
            OUTPUT[2 * written].store(node as u32, Relaxed);
            OUTPUT[2 * written + 1].store(flags, Relaxed);
            written += 1;
            let depth = (flags >> 8) + 1;
            let rails = (flags << 1) & 255;
            let mut child = first as usize;
            while child < count {
                if FIRST[child].load(Relaxed) != VISITED {
                    let more = (child != first as usize) as u32;
                    INPUT[2 * size].store(child as u32, Relaxed);
                    INPUT[2 * size + 1].store((depth << 8) | rails | more, Relaxed);
                    size += 1;
                }
                child = NEXT[child].load(Relaxed) as usize;
            }
        }
    }
    written == count
}

// A message is shared through a jump only if it precedes every edit
// along that jump. Double the jump length while retaining the first cutoff.
#[unsafe(no_mangle)]
pub extern "C" fn extend(count: usize) -> i32 {
    if count > LIMIT {
        return -1;
    }
    let mut any = false;
    for i in 0..count {
        let middle = INPUT[2 * i].load(Relaxed) as usize;
        if middle > count {
            return -1;
        }
        let parent = if middle == count {
            count
        } else {
            INPUT[2 * middle].load(Relaxed) as usize
        };
        let threshold = if parent < count {
            any = true;
            INPUT[2 * i + 1]
                .load(Relaxed)
                .min(INPUT[2 * middle + 1].load(Relaxed))
        } else {
            0
        };
        OUTPUT[2 * i].store(parent as u32, Relaxed);
        OUTPUT[2 * i + 1].store(threshold, Relaxed);
    }
    any as i32
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
