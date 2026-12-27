#![no_std]

mod base64;
mod kernel;

const LIMIT: usize = 3 * 16_384;

#[unsafe(no_mangle)]
pub static mut INPUT: [u8; LIMIT] = [0; LIMIT];
#[unsafe(no_mangle)]
pub static mut OUTPUT: [u8; LIMIT / 3 * 4] = [0; LIMIT / 3 * 4];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    if count > LIMIT {
        return false;
    }
    // SAFETY: separate buffers in unshared Wasm memory, no host callbacks.
    unsafe { base64::encode(&INPUT[..count], &mut OUTPUT[..]) };
    true
}
