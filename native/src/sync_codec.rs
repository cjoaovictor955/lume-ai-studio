#![no_std]

mod base64;
mod kernel;

const LIMIT: usize = 3 * 16_384;
const ENCODED: usize = LIMIT / 3 * 4;

#[unsafe(no_mangle)]
pub static mut INPUT: [u8; LIMIT] = [0; LIMIT];
#[unsafe(no_mangle)]
pub static mut OUTPUT: [u8; ENCODED] = [0; ENCODED];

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

const DIGITS: [u8; 256] = {
    let mut table = [0xff; 256];
    let mut i = 0;
    while i < base64::ALPHABET.len() {
        table[base64::ALPHABET[i] as usize] = i as u8;
        i += 1;
    }
    table
};

fn unpack(group: [u8; 4]) -> Option<[u8; 3]> {
    let [a, b, c, d] = group.map(|ch| DIGITS[ch as usize]);
    if a | b | c | d == 0xff {
        return None;
    }
    Some([a << 2 | b >> 4, b << 4 | c >> 2, c << 6 | d])
}

// The host strips final padding. Non-alphabet input (including embedded
// padding and whitespace) is left to atob on the entire original string.
#[unsafe(no_mangle)]
pub extern "C" fn decode(count: usize) -> bool {
    if count > ENCODED || count % 4 == 1 {
        return false;
    }
    // SAFETY: reverse the same disjoint buffers as run, with no host calls
    // or threads. At most ENCODED / 4 * 3 decoded bytes fit in INPUT.
    let (encoded, bytes) = unsafe { (&OUTPUT[..count], &mut INPUT[..]) };
    let (groups, rest) = encoded.as_chunks::<4>();
    let (full, tail) = bytes.as_chunks_mut::<3>().0.split_at_mut(groups.len());
    for (&group, dest) in groups.iter().zip(full) {
        let Some(decoded) = unpack(group) else {
            return false;
        };
        *dest = decoded;
    }
    if !rest.is_empty() {
        let mut last = [b'A'; 4];
        last[..rest.len()].copy_from_slice(rest);
        let Some(decoded) = unpack(last) else {
            return false;
        };
        tail[0] = decoded;
    }
    true
}
