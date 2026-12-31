#![no_std]

use core::sync::atomic::{AtomicU16, AtomicU32, Ordering::Relaxed};

const LIMIT: usize = 16_384;

#[unsafe(no_mangle)]
pub static INPUT: [AtomicU16; LIMIT] = [const { AtomicU16::new(0) }; LIMIT];
#[unsafe(no_mangle)]
pub static OUTPUT: [AtomicU32; 4] = [const { AtomicU32::new(0) }; 4];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

// The optional key is the existing wrapping base-31 change detector for
// system instructions. Compute it in the same pass, on the original UTF-16.
#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize, more: bool, keyed: bool, seed: u32) -> bool {
    let Some(mut input) = INPUT.get(..count) else {
        return false;
    };
    if more
        && input
            .last()
            .is_some_and(|u| u.load(Relaxed) & 0xfc00 == 0xd800)
    {
        input = &input[..count - 1];
    }
    if keyed {
        scan::<true>(input, seed);
    } else {
        scan::<false>(input, 0);
    }
    true
}

fn scan<const KEYED: bool>(input: &[AtomicU16], mut key: u32) {
    let mut quarters = input.len() as u32 * 4;
    let mut bytes = input.len() as u32 * 2;
    let mut high = false;
    for unit in input {
        let code = unit.load(Relaxed);
        if KEYED {
            key = key.wrapping_mul(31).wrapping_add(code as u32);
        }
        match code {
            0..=7 | 11 | 14..=31 => bytes += 4,
            0..=0x2ff => {}
            0x300..=0x7ff => quarters += 3,
            0x2000..=0x206f => bytes += 1,
            0xd800..=0xdfff => {
                quarters += 10;
                // Initially budget a JSON escape for each high surrogate.
                // A matching low surrogate cancels the surcharge for both.
                if high && code >= 0xdc00 {
                    bytes -= 4;
                } else {
                    bytes += 4;
                }
            }
            _ => {
                bytes += 1;
                quarters += 10;
            }
        }
        high = code & 0xfc00 == 0xd800;
    }
    OUTPUT[0].store(quarters, Relaxed);
    OUTPUT[1].store(bytes, Relaxed);
    OUTPUT[2].store(input.len() as u32, Relaxed);
    OUTPUT[3].store(key, Relaxed);
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
