// Each standalone module has its own unshared memory and no host imports.
// The host only reads and writes exported buffers between synchronous calls.
#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
compile_error!("These buffers require single-threaded WebAssembly");

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
