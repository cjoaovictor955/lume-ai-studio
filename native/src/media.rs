#![no_std]

mod base64;
mod kernel;

const LIMIT: usize = 12 * 1024;
const WAV_HEADER: usize = 44;

#[unsafe(no_mangle)]
pub static mut INPUT: [f32; LIMIT] = [0.0; LIMIT];
#[unsafe(no_mangle)]
pub static mut HEADER: [u8; LIMIT * 2] = [0; LIMIT * 2];
#[unsafe(no_mangle)]
pub static mut OUTPUT: [u8; LIMIT * 2 / 3 * 4] = [0; LIMIT * 2 / 3 * 4];

#[unsafe(no_mangle)]
pub extern "C" fn capacity() -> usize {
    LIMIT
}

fn quantize(sample: f32) -> i16 {
    // Match Math.round for negative ties as well. A NaN cast yields zero.
    let x = sample.clamp(-1.0, 1.0) as f64 * 32767.0 + 0.5;
    let truncated = x as i16;
    truncated - i16::from(x < truncated as f64)
}

#[unsafe(no_mangle)]
pub extern "C" fn run(count: usize, prefix: usize) -> bool {
    if !matches!(prefix, 0 | WAV_HEADER) || count > LIMIT - prefix / 2 {
        return false;
    }
    // SAFETY: disjoint buffers, no host access during the synchronous call.
    let (samples, bytes, output) = unsafe {
        (
            &INPUT[..count],
            &mut HEADER[..prefix + count * 2],
            &mut OUTPUT[..],
        )
    };
    let (pcm, _) = bytes[prefix..].as_chunks_mut::<2>();
    for (&sample, dest) in samples.iter().zip(pcm) {
        *dest = quantize(sample).to_le_bytes();
    }
    base64::encode(bytes, output);
    true
}
