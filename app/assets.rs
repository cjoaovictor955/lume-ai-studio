#![no_std]

// The build lists only the files in a fresh Vite output. No URL becomes a filesystem path.
include!(env!("LUME_ASSET_INDEX"));

/// # Safety
/// name must point to len readable bytes during the call. size is a writable aligned
/// usize. The returned bytes belong to the executable for the lifetime of the process.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lume_asset(name: *const u8, len: usize, size: *mut usize) -> *const u8 {
    if size.is_null() {
        return core::ptr::null();
    }
    unsafe { *size = 0 };
    if name.is_null() || len == 0 || len > 160 {
        return core::ptr::null();
    }
    let key = unsafe { core::slice::from_raw_parts(name, len) };
    for &(path, data) in ASSETS {
        if path == key {
            unsafe { *size = data.len() };
            return data.as_ptr();
        }
    }
    core::ptr::null()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lookup() {
        let mut len = 0;
        for &(path, bytes) in ASSETS {
            let data = unsafe { lume_asset(path.as_ptr(), path.len(), &mut len) };
            assert_eq!(len, bytes.len());
            assert_eq!(unsafe { core::slice::from_raw_parts(data, len) }, bytes);
        }
        for invalid in ["", "../index.html", "índice", "/index.html", "index.html\0"] {
            assert!(unsafe { lume_asset(invalid.as_ptr(), invalid.len(), &mut len) }.is_null());
            assert_eq!(len, 0);
        }
    }
}
