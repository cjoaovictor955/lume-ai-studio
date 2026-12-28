pub(super) const ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn group(a: u8, b: u8, c: u8) -> [u8; 4] {
    [
        ALPHABET[(a >> 2) as usize],
        ALPHABET[(((a & 3) << 4) | (b >> 4)) as usize],
        ALPHABET[(((b & 15) << 2) | (c >> 6)) as usize],
        ALPHABET[(c & 63) as usize],
    ]
}

// Full blocks are multiples of three. Only the last block needs padding.
pub fn encode(input: &[u8], output: &mut [u8]) {
    let (groups, rest) = input.as_chunks::<3>();
    let (blocks, _) = output.as_chunks_mut::<4>();
    let (full, tail) = blocks.split_at_mut(groups.len());
    for (&[a, b, c], dest) in groups.iter().zip(full) {
        *dest = group(a, b, c);
    }
    if let Some(&a) = rest.first() {
        tail[0] = group(a, rest.get(1).copied().unwrap_or_default(), 0);
        tail[0][rest.len() + 1..].fill(b'=');
    }
}
