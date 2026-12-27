#![no_std]

use core::sync::atomic::{AtomicU16, AtomicU32, Ordering::Relaxed};

const LIMIT: usize = 16_384;

#[unsafe(no_mangle)]
pub static INPUT: [AtomicU16; LIMIT] = [const { AtomicU16::new(0) }; LIMIT];
#[unsafe(no_mangle)]
pub static OUTPUT: [AtomicU32; 2] = [const { AtomicU32::new(0) }; 2];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

// Return quarters of a Latin unit and the conservative request byte budget.
// The caller keeps UTF-16 pairs in one chunk. Lone surrogates escape as JSON.
#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    let Some(input) = INPUT.get(..count) else {
        return false;
    };
    let mut quarters = count as u32 * 4;
    let mut bytes = count as u32 * 2;
    let mut it = input.iter().peekable();
    while let Some(unit) = it.next() {
        match unit.load(Relaxed) {
            0..=7 | 11 | 14..=31 => bytes += 4,
            0..=0x2ff => {}
            0x300..=0x7ff => quarters += 3,
            0x2000..=0x206f => bytes += 1,
            high @ 0xd800..=0xdfff => {
                quarters += 10;
                if high < 0xdc00
                    && it
                        .next_if(|u| (0xdc00..=0xdfff).contains(&u.load(Relaxed)))
                        .is_some()
                {
                    quarters += 10;
                } else {
                    bytes += 4;
                }
            }
            _ => {
                bytes += 1;
                quarters += 10;
            }
        }
    }
    OUTPUT[0].store(quarters, Relaxed);
    OUTPUT[1].store(bytes, Relaxed);
    true
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
