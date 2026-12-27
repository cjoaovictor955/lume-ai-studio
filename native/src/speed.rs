#![no_std]

mod kernel;

// One bin per second including the final capped bin at 3600 s.
const LIMIT: usize = 3601;
const PIXEL_BYTES: usize = 65_536;

#[unsafe(no_mangle)]
pub static mut INPUT: [f64; LIMIT] = [0.0; LIMIT];
#[unsafe(no_mangle)]
pub static mut OUTPUT: [f64; 2] = [0.0; 2];
#[unsafe(no_mangle)]
pub static mut RGBA: [u8; PIXEL_BYTES] = [0; PIXEL_BYTES];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

#[unsafe(no_mangle)]
pub extern "C" fn painted(bytes: usize) -> i32 {
    if bytes > PIXEL_BYTES || !bytes.is_multiple_of(4) {
        return -1;
    }
    // SAFETY: RGBA cannot change during the synchronous Wasm call.
    let pixels = unsafe { &RGBA[..bytes] };
    let (rgba, _) = pixels.as_chunks::<4>();
    i32::from(rgba.iter().any(|pixel| pixel[3] != 255))
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize) -> bool {
    if count == 0 || count > LIMIT {
        return false;
    }
    // SAFETY: disjoint buffers, no host access during the synchronous call.
    let (bins, output) = unsafe { (&mut INPUT[..count], &mut OUTPUT[..]) };
    if !bins.iter().all(|&value| value >= 0.0) {
        return false;
    }
    let (left, mid, right) = bins.select_nth_unstable_by(count / 2, |a, b| {
        a.partial_cmp(b).unwrap_or(core::cmp::Ordering::Equal)
    });
    // Divide before averaging to preserve the TypeScript rounding order.
    let upper = *mid / 3.5;
    let lower = if count.is_multiple_of(2) {
        left.iter().copied().fold(0.0, f64::max) / 3.5
    } else {
        upper
    };
    output[0] = (lower + upper) / 2.0;
    output[1] = right.iter().copied().fold(*mid, f64::max) / 3.5;
    true
}
