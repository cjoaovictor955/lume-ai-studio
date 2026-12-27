#![no_std]

use core::sync::atomic::{AtomicU16, AtomicU32, Ordering::Relaxed};

const LIMIT: usize = 131_072;
const SIZE: usize = 1_800;

#[unsafe(no_mangle)]
pub static INPUT: [AtomicU16; LIMIT] = [const { AtomicU16::new(0) }; LIMIT];
// Number of cuts followed by UTF-16 offsets after the blank lines.
#[unsafe(no_mangle)]
pub static OUTPUT: [AtomicU32; 1 + LIMIT / SIZE] = [const { AtomicU32::new(0) }; 1 + LIMIT / SIZE];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

// Only ASCII punctuation is structural. Never truncate a non-ASCII unit into one.
fn unit(i: usize) -> u8 {
    u8::try_from(INPUT[i].load(Relaxed)).unwrap_or(255)
}

fn marker_end(mut i: usize, end: usize, marker: u8) -> usize {
    while i < end && unit(i) == marker {
        i += 1;
    }
    i
}

fn nested(mut i: usize, end: usize) -> bool {
    if i == end {
        return false;
    }
    match unit(i) {
        b'\t' | b' ' | b'>' => return true,
        b'*' | b'+' | b'-' => {}
        b'0'..=b'9' => {
            while i < end && unit(i).is_ascii_digit() {
                i += 1;
            }
            if i == end || !matches!(unit(i), b')' | b'.') {
                return false;
            }
        }
        _ => return false,
    }
    i + 1 == end || matches!(unit(i + 1), b'\t' | b' ')
}

// Global link definitions and CR are checked by the caller, including in the
// last incomplete line. Stop at the first ambiguous container, as in TS.
#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    if count > LIMIT {
        return false;
    }
    let (mut start, mut i, mut cuts) = (0, 0, 0);
    let (mut marker, mut width) = (0, 0);
    while i < count {
        let mut end = i;
        let mut html = false;
        while end < count && unit(end) != b'\n' {
            html |= unit(end) == b'<';
            end += 1;
        }
        if end == count {
            break;
        }
        if width != 0 {
            let first = marker_end(i, end.min(i + 3), b' ');
            let last = marker_end(first, end, marker);
            if last - first >= width && (last..end).all(|j| matches!(unit(j), b'\t' | b' ')) {
                width = 0;
            }
        } else {
            let first = unit(i);
            let run = if matches!(first, b'`' | b'~') {
                marker_end(i, end, first) - i
            } else {
                0
            };
            if run >= 3 {
                marker = first;
                width = run;
                if first == b'`' && (i + width..end).any(|j| unit(j) == b'`') {
                    break;
                }
            } else if html || nested(i, end) {
                break;
            }
        }
        i = end + 1;
        if width == 0 && end - start >= SIZE && i + 1 < count && unit(i) == b'\n' {
            i += 1;
            start = i;
            cuts += 1;
            OUTPUT[cuts].store(i as u32, Relaxed);
        }
    }
    OUTPUT[0].store(cuts as u32, Relaxed);
    true
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
