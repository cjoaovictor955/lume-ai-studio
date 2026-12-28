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

const WINDOWS: usize = 512;
const ROWS: usize = 24;
const ROW_BYTES: usize = 48 * 4;
const FRAME: usize = ROWS * ROW_BYTES;

#[unsafe(no_mangle)]
pub static mut RESULTS: [f64; WINDOWS] = [0.0; WINDOWS];

#[unsafe(no_mangle)]
pub extern "C" fn windows() -> usize {
    WINDOWS
}

// The first half accumulates mono, the second receives successive channels.
#[unsafe(no_mangle)]
pub extern "C" fn mix(count: usize, channels: usize, index: usize) -> bool {
    if count > LIMIT / 2 || index >= channels {
        return false;
    }
    // SAFETY: the host cannot access the unshared memory during this call.
    let (mono, source) = unsafe { &mut INPUT[..] }.split_at_mut(LIMIT / 2);
    let dest = &mut mono[..count];
    if index == 0 {
        dest.fill(0.0);
    }
    // JS divides and adds as doubles, rounding to Float32 after each channel.
    let pairs = dest.iter_mut().zip(source.iter());
    if channels == 2 {
        for (out, &sample) in pairs {
            *out = (f64::from(*out) + f64::from(sample) * 0.5) as f32;
        }
    } else {
        for (out, &sample) in pairs {
            *out = (f64::from(*out) + f64::from(sample) / channels as f64) as f32;
        }
    }
    true
}

#[unsafe(no_mangle)]
pub extern "C" fn energy(count: usize, size: usize) -> usize {
    if count > LIMIT || size == 0 || size > LIMIT || count.div_ceil(size) > WINDOWS {
        return 0;
    }
    // SAFETY: separate buffers, bounded above, accessed only by this call.
    let (samples, results) = unsafe { (&INPUT[..count], &mut RESULTS[..]) };
    // Interleave independent windows without reordering the sums within each one.
    let mut pairs = samples.chunks_exact(size * 2);
    let paired = pairs.len() * 2;
    for (pair, out) in pairs.by_ref().zip(results.chunks_exact_mut(2)) {
        let (left, right) = pair.split_at(size);
        let (mut a, mut b) = (0.0, 0.0);
        for (&x, &y) in left.iter().zip(right) {
            a += f64::from(x) * f64::from(x);
            b += f64::from(y) * f64::from(y);
        }
        out[0] = a / size as f64;
        out[1] = b / size as f64;
    }
    for (window, out) in pairs.remainder().chunks(size).zip(&mut results[paired..]) {
        let mut sum = 0.0;
        for &sample in window {
            let value = f64::from(sample);
            sum += value * value;
        }
        *out = sum / window.len() as f64;
    }
    count.div_ceil(size)
}

#[unsafe(no_mangle)]
pub extern "C" fn motion() -> f64 {
    // SAFETY: two fixed RGBA grids fit in HEADER. No host callbacks or shared memory.
    let (frames, results) = unsafe { (&HEADER[..2 * FRAME], &mut RESULTS[..ROWS]) };
    let (now, before) = frames.split_at(FRAME);
    let mut total = 0.0;
    for ((a, b), line) in now
        .chunks_exact(ROW_BYTES)
        .zip(before.chunks_exact(ROW_BYTES))
        .zip(results)
    {
        let mut diff = 0_u32;
        for (p, q) in a.chunks_exact(4).zip(b.chunks_exact(4)) {
            for c in 0..3 {
                diff += u32::from(p[c].abs_diff(q[c]));
            }
        }
        *line = f64::from(diff) / (48.0 * 3.0 * 255.0);
        total += *line;
    }
    total * 100.0 / ROWS as f64
}
